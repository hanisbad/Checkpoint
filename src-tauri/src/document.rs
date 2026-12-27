//! Read the text of the main Word document only. Never extract archives to disk,
//! execute macros, follow external relationships or resolve external entities.
use quick_xml::{Reader, events::Event};
use std::io::{Cursor, Read};
use zip::ZipArchive;

const XML_LIMIT: u64 = 4 * 1024 * 1024;
const TEXT_LIMIT: usize = 256 * 1024;

pub fn word_text(bytes: &[u8]) -> Option<String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).ok()?;
    let part = archive.by_name("word/document.xml").ok()?;
    if part.size() > XML_LIMIT {
        return None;
    }
    let mut xml = String::new();
    part.take(XML_LIMIT + 1).read_to_string(&mut xml).ok()?;
    if xml.len() > XML_LIMIT as usize {
        return None;
    }
    let mut reader = Reader::from_str(&xml);
    let mut in_text = false;
    let mut out = String::new();
    loop {
        match reader.read_event().ok()? {
            Event::Start(tag) if tag.local_name().as_ref() == "t" => in_text = true,
            Event::End(tag) => match tag.local_name().as_ref() {
                "t" => in_text = false,
                "p" => out.push('\n'),
                _ => {}
            },
            Event::Empty(tag) => match tag.local_name().as_ref() {
                "tab" => out.push('\t'),
                "br" | "cr" => out.push('\n'),
                _ => {}
            },
            Event::Text(t) if in_text => out.push_str(t.as_ref()),
            Event::GeneralRef(r) if in_text => {
                if let Some(c) = r.resolve_char_ref().ok()? {
                    out.push(c)
                } else {
                    out.push_str(quick_xml::escape::resolve_xml_entity(r.as_ref())?)
                }
            }
            Event::DocType(_) => return None,
            Event::Eof => break,
            _ => {}
        }
        if out.len() > TEXT_LIMIT {
            return None;
        }
    }
    if out.trim().is_empty() {
        None
    } else {
        Some(out)
    }
}
