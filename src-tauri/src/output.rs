use encoding_rs::{Decoder, GBK};

#[derive(Default)]
pub struct OutputDecoder {
    pending: Vec<u8>,
    gbk: Option<Decoder>,
    ansi: u8,
}

impl OutputDecoder {
    pub fn decode(&mut self, bytes: &[u8], last: bool) -> String {
        self.pending.extend_from_slice(bytes);
        let mut text = String::new();
        if self.gbk.is_none() {
            match std::str::from_utf8(&self.pending) {
                Ok(value) => {
                    text.push_str(value);
                    self.pending.clear();
                }
                Err(error) if error.error_len().is_none() && !last => {
                    text.push_str(
                        std::str::from_utf8(&self.pending[..error.valid_up_to()]).unwrap(),
                    );
                    self.pending.drain(..error.valid_up_to());
                }
                Err(_) => {
                    self.gbk = Some(GBK.new_decoder());
                }
            }
        }
        if let Some(decoder) = &mut self.gbk {
            text.reserve(self.pending.len() * 4 + 32);
            let _ = decoder.decode_to_string(&self.pending, &mut text, last);
            self.pending.clear();
        }
        let mut clean = String::with_capacity(text.len());
        for ch in text.chars() {
            self.ansi = match (self.ansi, ch) {
                (0, '\u{1b}') => 1,
                (0, _) => {
                    clean.push(ch);
                    0
                }
                (1, '[') => 2,
                (1, ']') => 3,
                (1, _) => 0,
                (2, '@'..='~') => 0,
                (2, _) => 2,
                (3, '\u{7}') => 0,
                (3, '\u{1b}') => 4,
                (3, _) => 3,
                (4, '\\') => 0,
                (4, _) => 3,
                _ => 0,
            };
        }
        clean
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_utf8_and_ansi_are_decoded_incrementally() {
        let mut decoder = OutputDecoder::default();
        let bytes = "中文".as_bytes();
        assert_eq!(decoder.decode(&bytes[..2], false), "");
        assert_eq!(decoder.decode(&bytes[2..4], false), "中");
        assert_eq!(decoder.decode(&bytes[4..], false), "文");
        assert_eq!(decoder.decode(b"\x1b[3", false), "");
        assert_eq!(decoder.decode(b"1mred\x1b[0m", false), "red");
    }
    #[test]
    fn gbk_output_and_split_osc_are_supported() {
        let mut decoder = OutputDecoder::default();
        let (bytes, _, _) = GBK.encode("中文");
        assert_eq!(decoder.decode(&bytes, false), "中文");
        assert_eq!(decoder.decode(b"\x1b]title", false), "");
        assert_eq!(decoder.decode(b"\x07ok", true), "ok");
    }
}
