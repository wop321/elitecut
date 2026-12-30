//! Moves the index of an MP4 file to its front, so it can start playing on the web before it is all there.

use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};

/// Above this, copying the file takes too long to be worth it.
const LARGEST: u64 = 2 << 30;

struct Part {
    name: [u8; 4],
    start: u64,
    size: u64,
}

fn parts(file: &mut File, end: u64) -> io::Result<Vec<Part>> {
    let mut found = vec![];
    let mut start = 0;
    while start + 8 <= end {
        file.seek(SeekFrom::Start(start))?;
        let mut head = [0; 16];
        file.read_exact(&mut head[..8])?;
        let mut size = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as u64;
        if size == 1 {
            file.read_exact(&mut head[8..])?;
            size = u64::from_be_bytes(head[8..].try_into().expect("8 bytes"));
        }
        if size < 8 || size > end - start {
            return Err(io::ErrorKind::InvalidData.into());
        }
        found.push(Part { name: [head[4], head[5], head[6], head[7]], start, size });
        start += size;
    }
    Ok(found)
}

/// Adds `shift` to every place in the file that the index mentions.
fn move_places(index: &mut [u8], shift: u64) -> Option<()> {
    let mut at = 0;
    while at + 8 <= index.len() {
        let size = u32::from_be_bytes(index[at..at + 4].try_into().ok()?) as usize;
        let name: [u8; 4] = index[at + 4..at + 8].try_into().ok()?;
        let inside = index.get_mut(at + 8..at + size)?;
        match &name {
            b"trak" | b"mdia" | b"minf" | b"stbl" => move_places(inside, shift)?,
            b"stco" => {
                for place in inside.get_mut(8..)?.as_chunks_mut::<4>().0 {
                    *place = (u32::from_be_bytes(*place).checked_add(shift.try_into().ok()?)?).to_be_bytes();
                }
            }
            b"co64" => {
                for place in inside.get_mut(8..)?.as_chunks_mut::<8>().0 {
                    *place = (u64::from_be_bytes(*place) + shift).to_be_bytes();
                }
            }
            _ => {}
        }
        at += size.max(8);
    }
    Some(())
}

/// Writes `from` to `to`, a new file, with its index first. False when it is best left as it is.
pub fn index_first(from: &Path, to: &Path) -> io::Result<bool> {
    let mut file = File::open(from)?;
    let end = file.metadata()?.len();
    let parts = parts(&mut file, end)?;
    let find = |name: &[u8; 4]| parts.iter().find(|p| &p.name == name);
    let (Some(index), Some(data)) = (find(b"moov"), find(b"mdat")) else { return Ok(false) };
    if index.start < data.start || end > LARGEST {
        return Ok(false);
    }
    let mut bytes = vec![0; index.size as usize];
    file.seek(SeekFrom::Start(index.start))?;
    file.read_exact(&mut bytes)?;
    if move_places(&mut bytes[8..], index.size).is_none() {
        return Ok(false);
    }
    let mut out = File::create_new(to)?;
    let mut copy = |from: u64, until: u64, out: &mut File| -> io::Result<()> {
        file.seek(SeekFrom::Start(from))?;
        io::copy(&mut (&mut file).take(until - from), out).map(|_| ())
    };
    let done = copy(0, data.start, &mut out)
        .and_then(|()| out.write_all(&bytes))
        .and_then(|()| copy(data.start, index.start, &mut out))
        .and_then(|()| copy(index.start + index.size, end, &mut out));
    if let Err(e) = done {
        drop(out);
        let _ = std::fs::remove_file(to);
        return Err(e);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(name: &[u8; 4], inside: &[u8]) -> Vec<u8> {
        [&(inside.len() as u32 + 8).to_be_bytes()[..], name, inside].concat()
    }

    #[test]
    fn the_index_still_points_at_the_data() {
        let place = |v: u32| [&[0, 0, 0, 0, 0, 0, 0, 1][..], &v.to_be_bytes()].concat();
        let index = |v| part(b"moov", &part(b"trak", &part(b"mdia", &part(b"minf", &part(b"stbl", &part(b"stco", &place(v)))))));
        let before = [part(b"ftyp", b"isom"), part(b"mdat", b"....HERE..")].concat();
        let at = before.windows(4).position(|w| w == b"HERE").unwrap() as u32;
        let name = |n: &str| std::env::temp_dir().join(format!("elitecut-test-{n}-{}", std::process::id()));
        let (from, to) = (name("from"), name("to"));
        std::fs::write(&from, [before.clone(), index(at)].concat()).unwrap();
        assert!(index_first(&from, &to).unwrap());
        let after = std::fs::read(&to).unwrap();
        let moved = after.windows(4).position(|w| w == b"HERE").unwrap() as u32;
        assert_eq!(after, [part(b"ftyp", b"isom"), index(moved), part(b"mdat", b"....HERE..")].concat());
        let _ = (std::fs::remove_file(from), std::fs::remove_file(to));
    }
}
