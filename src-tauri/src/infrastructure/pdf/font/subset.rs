use std::collections::{BTreeMap, HashSet, VecDeque};

const KEPT_TABLES: &[[u8; 4]] = &[
    *b"OS/2", *b"cmap", *b"cvt ", *b"fpgm", *b"glyf", *b"head", *b"hhea", *b"hmtx", *b"loca",
    *b"maxp", *b"name", *b"post", *b"prep",
];

/// Subset a standalone TrueType (`sfnt`) font while preserving original glyph
/// IDs so `CIDToGIDMap /Identity`, `W`, `ToUnicode`, and glyph-id text encoding
/// remain valid without renumbering.
///
/// Unused glyphs have their `glyf` outlines emptied (`loca[g] == loca[g+1]`),
/// non-essential OpenType layout/bitmap tables are stripped, and composite
/// glyph components are transitively retained starting from `used_gids` + `.notdef` (0).
pub(crate) fn subset_truetype_font(data: &[u8], used_gids: &[u16]) -> Result<Vec<u8>, String> {
    let tag = data.get(0..4).ok_or("font too short for sfnt tag")?;
    if tag != b"\x00\x01\x00\x00" && tag != b"true" {
        return Err("not a standalone TrueType sfnt".to_string());
    }
    let num_tables = read_u16(data, 4)? as usize;
    if data.len() < 12 + num_tables * 16 {
        return Err("sfnt table directory truncated".to_string());
    }

    let mut tables: BTreeMap<[u8; 4], Vec<u8>> = BTreeMap::new();
    for i in 0..num_tables {
        let rec = 12 + i * 16;
        let table_tag: [u8; 4] = data[rec..rec + 4]
            .try_into()
            .map_err(|_| "invalid table tag")?;
        if !KEPT_TABLES.contains(&table_tag) {
            continue;
        }
        let offset = read_u32(data, rec + 8)? as usize;
        let length = read_u32(data, rec + 12)? as usize;
        let end = offset
            .checked_add(length)
            .ok_or("table offset/length overflow")?;
        let slice = data
            .get(offset..end)
            .ok_or_else(|| format!("table {:?} out of bounds", String::from_utf8_lossy(&table_tag)))?;
        tables.insert(table_tag, slice.to_vec());
    }

    let head = tables.get(b"head").ok_or("missing head table")?.clone();
    let maxp = tables.get(b"maxp").ok_or("missing maxp table")?;
    let loca = tables.get(b"loca").ok_or("missing loca table")?;
    let glyf = tables.get(b"glyf").ok_or("missing glyf table")?;

    if head.len() < 54 {
        return Err("head table too short".to_string());
    }
    let num_glyphs = read_u16(maxp, 4)? as usize;
    if num_glyphs == 0 {
        return Err("font has 0 glyphs".to_string());
    }
    let loca_format = read_i16(&head, 50)?;
    let offsets = parse_loca(loca, num_glyphs, loca_format)?;

    let keep_gids = collect_glyph_closure(glyf, &offsets, num_glyphs, used_gids);
    let (new_glyf, new_offsets) = rebuild_glyf(glyf, &offsets, num_glyphs, &keep_gids);

    let use_short_loca =
        new_glyf.len() <= 0x1_FFFE && new_offsets.iter().all(|off| *off % 2 == 0);
    let new_loca = encode_loca(&new_offsets, use_short_loca);
    let new_loca_format: i16 = if use_short_loca { 0 } else { 1 };

    let mut new_head = head;
    new_head[8..12].copy_from_slice(&[0, 0, 0, 0]);
    new_head[50..52].copy_from_slice(&new_loca_format.to_be_bytes());

    tables.insert(*b"head", new_head);
    tables.insert(*b"loca", new_loca);
    tables.insert(*b"glyf", new_glyf);

    assemble_sfnt(tag, &tables)
}

fn parse_loca(loca: &[u8], num_glyphs: usize, loca_format: i16) -> Result<Vec<usize>, String> {
    let count = num_glyphs + 1;
    let mut offsets = Vec::with_capacity(count);
    match loca_format {
        0 => {
            if loca.len() < count * 2 {
                return Err("short loca table truncated".to_string());
            }
            for i in 0..count {
                offsets.push((read_u16(loca, i * 2)? as usize) * 2);
            }
        }
        1 => {
            if loca.len() < count * 4 {
                return Err("long loca table truncated".to_string());
            }
            for i in 0..count {
                offsets.push(read_u32(loca, i * 4)? as usize);
            }
        }
        other => return Err(format!("unsupported indexToLocFormat: {other}")),
    }
    Ok(offsets)
}

fn collect_glyph_closure(
    glyf: &[u8],
    offsets: &[usize],
    num_glyphs: usize,
    used_gids: &[u16],
) -> HashSet<u16> {
    let mut keep = HashSet::new();
    let mut queue = VecDeque::new();

    if keep.insert(0u16) {
        queue.push_back(0u16);
    }
    for &gid in used_gids {
        if (gid as usize) < num_glyphs && keep.insert(gid) {
            queue.push_back(gid);
        }
    }

    while let Some(gid) = queue.pop_front() {
        let idx = gid as usize;
        let Some(&start) = offsets.get(idx) else {
            continue;
        };
        let Some(&end) = offsets.get(idx + 1) else {
            continue;
        };
        if end <= start || end > glyf.len() {
            continue;
        }
        let glyph_bytes = &glyf[start..end];
        let Ok(num_contours) = read_i16(glyph_bytes, 0) else {
            continue;
        };
        if num_contours >= 0 {
            continue;
        }
        // Composite glyph: walk component records starting at offset 10.
        let mut cursor = 10usize;
        while let Ok(flags) = read_u16(glyph_bytes, cursor) {
            let Ok(comp_gid) = read_u16(glyph_bytes, cursor + 2) else {
                break;
            };
            if (comp_gid as usize) < num_glyphs && keep.insert(comp_gid) {
                queue.push_back(comp_gid);
            }
            cursor += 4;
            cursor += if flags & 0x0001 != 0 { 4 } else { 2 }; // ARG_1_AND_2_ARE_WORDS
            if flags & 0x0008 != 0 {
                cursor += 2; // WE_HAVE_A_SCALE
            } else if flags & 0x0040 != 0 {
                cursor += 4; // WE_HAVE_AN_X_AND_Y_SCALE
            } else if flags & 0x0080 != 0 {
                cursor += 8; // WE_HAVE_A_TWO_BY_TWO
            }
            if flags & 0x0020 == 0 {
                break; // MORE_COMPONENTS
            }
        }
    }

    keep
}

fn rebuild_glyf(
    glyf: &[u8],
    offsets: &[usize],
    num_glyphs: usize,
    keep_gids: &HashSet<u16>,
) -> (Vec<u8>, Vec<u32>) {
    let mut new_glyf = Vec::new();
    let mut new_offsets = Vec::with_capacity(num_glyphs + 1);

    for gid in 0..num_glyphs {
        new_offsets.push(new_glyf.len() as u32);
        if keep_gids.contains(&(gid as u16)) {
            let start = offsets[gid];
            let end = offsets[gid + 1];
            if end > start && end <= glyf.len() {
                new_glyf.extend_from_slice(&glyf[start..end]);
                let padded = align4(new_glyf.len());
                new_glyf.resize(padded, 0);
            }
        }
    }
    new_offsets.push(new_glyf.len() as u32);
    (new_glyf, new_offsets)
}

fn encode_loca(offsets: &[u32], use_short: bool) -> Vec<u8> {
    if use_short {
        let mut out = Vec::with_capacity(offsets.len() * 2);
        for &off in offsets {
            out.extend_from_slice(&((off / 2) as u16).to_be_bytes());
        }
        out
    } else {
        let mut out = Vec::with_capacity(offsets.len() * 4);
        for &off in offsets {
            out.extend_from_slice(&off.to_be_bytes());
        }
        out
    }
}

fn assemble_sfnt(tag: &[u8], tables: &BTreeMap<[u8; 4], Vec<u8>>) -> Result<Vec<u8>, String> {
    let num_tables = u16::try_from(tables.len()).map_err(|_| "too many tables")?;
    let (search_range, entry_selector, range_shift) = sfnt_search_params(num_tables);

    let mut output = Vec::new();
    output.extend_from_slice(&tag[0..4]);
    output.extend_from_slice(&num_tables.to_be_bytes());
    output.extend_from_slice(&search_range.to_be_bytes());
    output.extend_from_slice(&entry_selector.to_be_bytes());
    output.extend_from_slice(&range_shift.to_be_bytes());

    let dir_size = 12 + tables.len() * 16;
    output.resize(dir_size, 0);

    let mut head_offset: Option<usize> = None;
    let mut offset = dir_size;
    for (idx, (table_tag, table_data)) in tables.iter().enumerate() {
        let rec = 12 + idx * 16;
        let csum = checksum(table_data);
        let length = table_data.len();
        output[rec..rec + 4].copy_from_slice(table_tag);
        output[rec + 4..rec + 8].copy_from_slice(&csum.to_be_bytes());
        output[rec + 8..rec + 12].copy_from_slice(&(offset as u32).to_be_bytes());
        output[rec + 12..rec + 16].copy_from_slice(&(length as u32).to_be_bytes());

        if table_tag == b"head" {
            head_offset = Some(offset);
        }

        output.extend_from_slice(table_data);
        let padded = align4(offset + length);
        output.resize(padded, 0);
        offset = padded;
    }

    if let Some(hoff) = head_offset {
        let total = checksum(&output);
        let adjustment = 0xB1B0_AFBAu32.wrapping_sub(total);
        if hoff + 12 <= output.len() {
            output[hoff + 8..hoff + 12].copy_from_slice(&adjustment.to_be_bytes());
        }
    }

    Ok(output)
}

fn sfnt_search_params(num_tables: u16) -> (u16, u16, u16) {
    let max_power = 1u16 << (15 - num_tables.leading_zeros() as u16);
    let search_range = max_power * 16;
    let entry_selector = max_power.trailing_zeros() as u16;
    let range_shift = num_tables * 16 - search_range;
    (search_range, entry_selector, range_shift)
}

fn checksum(data: &[u8]) -> u32 {
    let mut sum = 0u32;
    for chunk in data.chunks(4) {
        let mut padded = [0u8; 4];
        padded[..chunk.len()].copy_from_slice(chunk);
        sum = sum.wrapping_add(u32::from_be_bytes(padded));
    }
    sum
}

fn align4(value: usize) -> usize {
    (value + 3) & !3
}

fn read_u16(data: &[u8], offset: usize) -> Result<u16, String> {
    let bytes: [u8; 2] = data
        .get(offset..offset + 2)
        .ok_or("unexpected EOF reading u16")?
        .try_into()
        .map_err(|_| "u16 slice error")?;
    Ok(u16::from_be_bytes(bytes))
}

fn read_i16(data: &[u8], offset: usize) -> Result<i16, String> {
    let bytes: [u8; 2] = data
        .get(offset..offset + 2)
        .ok_or("unexpected EOF reading i16")?
        .try_into()
        .map_err(|_| "i16 slice error")?;
    Ok(i16::from_be_bytes(bytes))
}

fn read_u32(data: &[u8], offset: usize) -> Result<u32, String> {
    let bytes: [u8; 4] = data
        .get(offset..offset + 4)
        .ok_or("unexpected EOF reading u32")?
        .try_into()
        .map_err(|_| "u32 slice error")?;
    Ok(u32::from_be_bytes(bytes))
}

#[cfg(test)]
mod subset_tests {
    use super::*;

    #[test]
    fn composite_glyph_closure_retains_referenced_components() {
        // 4 glyphs:
        // 0 (.notdef): simple (4 bytes)
        // 1 (base): simple (4 bytes)
        // 2 (unused): simple (4 bytes)
        // 3 (composite): references glyph 1 (flags = 0x0000, comp_gid = 1, 2-byte args)
        let mut glyf = Vec::new();
        // gid 0
        let off0 = glyf.len();
        glyf.extend_from_slice(&1i16.to_be_bytes());
        glyf.extend_from_slice(&[0u8; 10]);
        // gid 1
        let off1 = glyf.len();
        glyf.extend_from_slice(&1i16.to_be_bytes());
        glyf.extend_from_slice(&[1u8; 10]);
        // gid 2
        let off2 = glyf.len();
        glyf.extend_from_slice(&1i16.to_be_bytes());
        glyf.extend_from_slice(&[2u8; 10]);
        // gid 3 (composite -> gid 1)
        let off3 = glyf.len();
        glyf.extend_from_slice(&(-1i16).to_be_bytes());
        glyf.extend_from_slice(&[0u8; 8]); // bbox
        glyf.extend_from_slice(&0x0000u16.to_be_bytes()); // flags: no more, byte args
        glyf.extend_from_slice(&1u16.to_be_bytes()); // component gid = 1
        glyf.extend_from_slice(&[0u8; 2]); // arg1, arg2
        let off4 = glyf.len();

        let offsets = vec![off0, off1, off2, off3, off4];
        let keep = collect_glyph_closure(&glyf, &offsets, 4, &[3]);
        assert!(keep.contains(&0), ".notdef must be retained");
        assert!(keep.contains(&3), "requested composite glyph must be retained");
        assert!(keep.contains(&1), "referenced component gid 1 must be retained");
        assert!(!keep.contains(&2), "unused gid 2 must be dropped");
    }

    #[test]
    fn subset_system_font_shrinks_and_parses_cleanly() {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let Some(face_info) = db.faces().next() else {
            return;
        };
        let Some(subset_result) = db.with_face_data(face_info.id, |data, face_index| {
            let standalone = crate::infrastructure::pdf::font::face::standalone_ttf_bytes(
                data,
                face_index,
            )?;
            let parsed = ttf_parser::Face::parse(&standalone, 0).ok()?;
            let gid_a = parsed.glyph_index('A')?.0;
            let subset = subset_truetype_font(&standalone, &[gid_a]).ok()?;
            Some((standalone.len(), subset, gid_a))
        }).flatten() else {
            return;
        };

        let (orig_len, subset_bytes, gid_a) = subset_result;
        assert!(
            subset_bytes.len() < orig_len,
            "subset ({}) must be smaller than standalone ({})",
            subset_bytes.len(),
            orig_len
        );
        let reparsed = ttf_parser::Face::parse(&subset_bytes, 0).expect("parse subsetted TTF");
        assert_eq!(reparsed.glyph_index('A').map(|g| g.0), Some(gid_a));
    }
}
