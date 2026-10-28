use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffTokenType {
    Unchanged,
    Removed,
    Added,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffToken {
    pub text: String,
    #[serde(rename = "type")]
    pub token_type: DiffTokenType,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffStats {
    pub added: usize,
    pub removed: usize,
}

#[inline]
fn is_cjk_ideograph(ch: char) -> bool {
    ('\u{4e00}'..='\u{9fff}').contains(&ch)
}

#[inline]
fn is_diff_word_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || matches!(ch, '_' | '+' | '#' | '.' | '/' | '%' | '-')
}

/// Tokenize text for inline diff preview:
/// - Each CJK character (`\u4e00`..=`\u9fff`) is an atomic token
/// - Consecutive ASCII word/identifier chars (`[A-Za-z0-9_+#./%-]+`) form one token
/// - Consecutive whitespace (`\s+`) forms one token
/// - Any other non-whitespace character is an atomic token
pub fn tokenize_for_diff(value: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = value.chars().peekable();

    while let Some(ch) = chars.next() {
        if is_cjk_ideograph(ch) {
            tokens.push(ch.to_string());
        } else if is_diff_word_char(ch) {
            let mut buf = String::new();
            buf.push(ch);
            while let Some(&next_ch) = chars.peek() {
                if is_diff_word_char(next_ch) {
                    buf.push(next_ch);
                    chars.next();
                } else {
                    break;
                }
            }
            tokens.push(buf);
        } else if ch.is_whitespace() {
            let mut buf = String::new();
            buf.push(ch);
            while let Some(&next_ch) = chars.peek() {
                if next_ch.is_whitespace() {
                    buf.push(next_ch);
                    chars.next();
                } else {
                    break;
                }
            }
            tokens.push(buf);
        } else {
            tokens.push(ch.to_string());
        }
    }

    tokens
}

/// Compute ordered LCS diff tokens between `original_text` and `next_text`.
pub fn build_diff_tokens(original_text: &str, next_text: &str) -> Vec<DiffToken> {
    let original_tokens = tokenize_for_diff(original_text);
    let next_tokens = tokenize_for_diff(next_text);
    let row_count = original_tokens.len() + 1;
    let col_count = next_tokens.len() + 1;
    let mut table = vec![vec![0usize; col_count]; row_count];

    for row in 1..row_count {
        for col in 1..col_count {
            if original_tokens[row - 1] == next_tokens[col - 1] {
                table[row][col] = table[row - 1][col - 1] + 1;
            } else {
                table[row][col] = table[row - 1][col].max(table[row][col - 1]);
            }
        }
    }

    let mut result = Vec::with_capacity(original_tokens.len() + next_tokens.len());
    let mut row = original_tokens.len();
    let mut col = next_tokens.len();

    while row > 0 && col > 0 {
        if original_tokens[row - 1] == next_tokens[col - 1] {
            result.push(DiffToken {
                text: next_tokens[col - 1].clone(),
                token_type: DiffTokenType::Unchanged,
            });
            row -= 1;
            col -= 1;
        } else if table[row - 1][col] >= table[row][col - 1] {
            result.push(DiffToken {
                text: original_tokens[row - 1].clone(),
                token_type: DiffTokenType::Removed,
            });
            row -= 1;
        } else {
            result.push(DiffToken {
                text: next_tokens[col - 1].clone(),
                token_type: DiffTokenType::Added,
            });
            col -= 1;
        }
    }

    while row > 0 {
        result.push(DiffToken {
            text: original_tokens[row - 1].clone(),
            token_type: DiffTokenType::Removed,
        });
        row -= 1;
    }

    while col > 0 {
        result.push(DiffToken {
            text: next_tokens[col - 1].clone(),
            token_type: DiffTokenType::Added,
        });
        col -= 1;
    }

    result.reverse();
    result
}

/// Count non-whitespace added and removed tokens between `original_text` and `next_text`.
pub fn count_diff_stats(original_text: &str, next_text: &str) -> DiffStats {
    build_diff_tokens(original_text, next_text).into_iter().fold(
        DiffStats::default(),
        |mut stats, token| {
            if !token.text.trim().is_empty() {
                match token.token_type {
                    DiffTokenType::Added => stats.added += 1,
                    DiffTokenType::Removed => stats.removed += 1,
                    DiffTokenType::Unchanged => {}
                }
            }
            stats
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_zero_added_removed_for_identical_strings() {
        assert_eq!(
            count_diff_stats("hello", "hello"),
            DiffStats {
                added: 0,
                removed: 0
            }
        );
    }

    #[test]
    fn reports_pure_addition_and_pure_deletion() {
        assert_eq!(
            count_diff_stats("", "abc"),
            DiffStats {
                added: 1,
                removed: 0
            }
        );
        assert_eq!(
            count_diff_stats("abc", ""),
            DiffStats {
                added: 0,
                removed: 1
            }
        );
    }

    #[test]
    fn treats_cjk_characters_as_atomic_tokens_and_ignores_whitespace() {
        assert_eq!(
            count_diff_stats("你好世界", "你好地球"),
            DiffStats {
                added: 2,
                removed: 2
            }
        );
        assert_eq!(
            count_diff_stats("a", "a   "),
            DiffStats {
                added: 0,
                removed: 0
            }
        );
    }
}
