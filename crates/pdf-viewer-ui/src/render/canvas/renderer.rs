//! Editor overlay text drawing on the shared CanvasRenderer (`draw_text_run`).

use super::draw::{draw_text_run_core, TextRunDrawSpec};
use super::CanvasRenderer;
use super::CoordinateMode;

impl CanvasRenderer {
    /// Draw one text run. All run geometry/style travels in `TextRunDrawSpec`
    /// (audit §C1: the old 13-positional signature was a Data Clump).
    pub(crate) fn draw_text_run(&self, spec: TextRunDrawSpec<'_>) {
        draw_text_run_core(&self.ctx, self.dpr, spec, CoordinateMode::EditorLocal);
    }
}
