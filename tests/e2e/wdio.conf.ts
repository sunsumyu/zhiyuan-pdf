import * as os from 'node:os';
import * as path from 'node:path';
import { existsSync } from 'node:fs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import type { Capabilities as Caps, Options } from '@wdio/types';

// 本目录的 package.json 设了 "type": "commonjs" 覆盖根项目的 ESM，
// 因此这里用 CommonJS 的 __dirname 即可，不需要从 import.meta.url 推导。

/**
 * Tauri v2 + WebdriverIO v7 + tauri-driver 2.0.6 配置。
 *
 * 链路：wdio (4444) → tauri-driver → msedgedriver → tauri 应用的 WebView2
 *
 * 注意 wdio v8/v9 与 tauri-driver 不兼容。
 * 参考社区可工作示例：https://github.com/Haprog/tauri-wdio-win-test
 *
 * 前置条件：
 *   1. `cargo install tauri-driver --locked`
 *   2. `tools/msedgedriver/msedgedriver.exe` 与本机 Edge 主版本号匹配
 *   3. 已经 `npm run e2e:build`，即在 `target/debug/pdf-viewer-standalone.exe` 有产物
 */

const repoRoot = path.resolve(__dirname, '..', '..');
const releaseBinary = path.join(repoRoot, 'target', 'release', 'pdf-viewer-standalone.exe');
const debugBinary = path.join(repoRoot, 'target', 'debug', 'pdf-viewer-standalone.exe');
// `npm run e2e:build` 生成 debug 产物，默认用它，避免本地旧 release 干扰回归测试。
const appBinary = existsSync(debugBinary) ? debugBinary : releaseBinary;
const msedgedriverPath = path.join(repoRoot, 'tools', 'msedgedriver', 'msedgedriver.exe');

/**
 * 选一个 tauri-driver / msedgedriver 都绑得上的端口对。
 *
 * 历史坑：4444/4445 与 5210/5211 都可能落进 Windows 保留的 TCP 排除范围
 * （`netsh int ipv4 show excludedportrange protocol=tcp`，Hyper-V/WSL 动态
 * 保留，重启后漂移）。一旦命中，tauri-driver 报
 * `can not listen to address: 127.0.0.1:<port>`，全部 E2E 以
 * `session not created` 崩掉——环境问题，非回归。故这里探测排除范围 +
 * 现有监听端口，动态挑一对空闲端口，不再写死。
 */
function isPortExcluded(): (p: number) => boolean {
    const ranges: Array<[number, number]> = [];
    try {
        const out = execFileSync(
            'netsh',
            ['int', 'ipv4', 'show', 'excludedportrange', 'protocol=tcp'],
            { encoding: 'utf8' },
        );
        for (const line of out.split(/\r?\n/)) {
            const m = line.trim().match(/^(\d+)\s+(\d+)/);
            if (m) ranges.push([Number(m[1]), Number(m[2])]);
        }
    } catch {
        // netsh 不可用（非 Windows）时视为无排除。
    }
    return (p) => ranges.some(([lo, hi]) => p >= lo && p <= hi);
}

function pickPortPair(): [number, number] {
    const excluded = isPortExcluded();
    const listening = new Set<number>();
    try {
        const out = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
        for (const line of out.split(/\r?\n/)) {
            const m = line.match(/LISTENING\s+(\d+)/);
            if (m) listening.add(Number(m[1]));
        }
    } catch {
        // netstat 不可用时退化为仅看排除范围。
    }
    const free = (p: number): boolean => !excluded(p) && !listening.has(p);
    for (let p = 4444; p < 5000; p++) {
        if (free(p) && free(p + 1)) return [p, p + 1];
    }
    throw new Error('no free TCP port pair in 4444..5000 for tauri-driver / msedgedriver');
}

const [tauriDriverPort, nativeDriverPort] = pickPortPair();

if (!existsSync(appBinary)) {
    throw new Error(
        `Tauri binary not found:\n  ${releaseBinary}\n  ${debugBinary}\n请先运行 \`npm run e2e:build\`。`,
    );
}
if (!existsSync(msedgedriverPath)) {
    throw new Error(`msedgedriver missing at ${msedgedriverPath} — runtime binary, untracked from git (62MB). Fetch the Edge WebDriver matching your WebView2 version (see any E2E log header, e.g. 151.0.4129.101) from https://msedgedriver.azureedge.net/<version>/edgedriver_win64.zip and place msedgedriver.exe at that path.`);
}

// 让 wdio 接受 tauri-driver 期待的非标准 capability shape。
interface CustomCaps {
    'tauri:options': {
        application?: string;
        webviewOptions?: Record<string, unknown>;
    };
}
type CapItem = (Caps.DesiredCapabilities & CustomCaps) | (Caps.W3CCapabilities & CustomCaps);
type CustomConfig = Omit<Options.Testrunner, 'capabilities'> & {
    capabilities: CapItem[];
};

let tauriDriverProc: ReturnType<typeof spawn> | null = null;

export const config: CustomConfig = {
    runner: 'local',
    autoCompileOpts: {
        autoCompile: true,
        tsNodeOpts: {
            transpileOnly: true,
            project: path.join(__dirname, 'tsconfig.json'),
        },
    },
    specs: [path.join(__dirname, 'specs', 'load_pdf.spec.ts')],
    maxInstances: 1,
    capabilities: [
        {
            maxInstances: 1,
            'tauri:options': {
                application: appBinary,
                webviewOptions: {},
            },
        },
    ],
    logLevel: 'info',
    bail: 0,
    waitforTimeout: 10_000,
    connectionRetryTimeout: 120_000,
    connectionRetryCount: 3,
    hostname: '127.0.0.1',
    port: tauriDriverPort,
    framework: 'mocha',
    reporters: ['spec'],
    mochaOpts: {
        ui: 'bdd',
        timeout: 60_000,
    },

    // 在 session 创建之前启动 tauri-driver。它会把 capabilities[0]['tauri:options'].application
    // 拿出来翻译给 msedgedriver 启动 WebView2 应用。
    beforeSession(): void {
        const tauriDriverBin = path.resolve(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
        if (!existsSync(tauriDriverBin)) {
            throw new Error(
                `tauri-driver not found at ${tauriDriverBin}. 请运行 \`cargo install tauri-driver --locked\`。`,
            );
        }
        tauriDriverProc = spawn(
            tauriDriverBin,
            [
                '--port',
                String(tauriDriverPort),
                '--native-port',
                String(nativeDriverPort),
                '--native-driver',
                msedgedriverPath,
            ],
            { stdio: ['ignore', 'inherit', 'inherit'] },
        );
        tauriDriverProc.on('error', (err) => {
            console.error('[wdio] tauri-driver spawn error:', err);
        });
    },

    afterSession(): void {
        if (tauriDriverProc && !tauriDriverProc.killed) {
            tauriDriverProc.kill();
            tauriDriverProc = null;
        }
        // Best-effort：杀掉孤儿进程。
        try {
            spawnSync('taskkill', ['/F', '/IM', 'tauri-driver.exe'], { stdio: 'ignore' });
            spawnSync('taskkill', ['/F', '/IM', 'msedgedriver.exe'], { stdio: 'ignore' });
            spawnSync('taskkill', ['/F', '/IM', 'pdf-viewer-standalone.exe'], { stdio: 'ignore' });
        } catch {
            // ignore
        }
    },
};
