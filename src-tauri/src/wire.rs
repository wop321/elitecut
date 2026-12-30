//! How numbers travel between the page and the engine. The other side is src/ai/wire.ts.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Float32,
    Int64,
    /// RGBA bytes, which become three planes of numbers.
    Picture,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Head {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: Kind,
    pub dims: Vec<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// -1 when the data stays with the engine, under `id`.
    pub bytes: i64,
}

const fn round8(n: usize) -> usize {
    n.div_ceil(8) * 8
}

pub fn unpack(body: &[u8]) -> Option<Vec<(Head, Option<&[u8]>)>> {
    let length = u32::from_le_bytes(body.get(..4)?.try_into().ok()?) as usize;
    let end = length.checked_add(4)?;
    let heads: Vec<Head> = serde_json::from_slice(body.get(4..end)?).ok()?;
    let mut at = round8(end);
    heads
        .into_iter()
        .map(|head| {
            let Ok(size) = usize::try_from(head.bytes) else { return Some((head, None)) };
            let data = body.get(at..at.checked_add(size)?)?;
            at += round8(size);
            Some((head, Some(data)))
        })
        .collect()
}

pub fn pack(tensors: &[(Head, &[u8])]) -> Vec<u8> {
    let heads: Vec<&Head> = tensors.iter().map(|(head, _)| head).collect();
    let heads = serde_json::to_vec(&heads).expect("plain data");
    let size = tensors.iter().fold(round8(4 + heads.len()), |sum, (_, data)| sum + round8(data.len()));
    let mut out = Vec::with_capacity(size);
    out.extend((heads.len() as u32).to_le_bytes());
    out.extend(&heads);
    for (_, data) in tensors {
        out.resize(round8(out.len()), 0);
        out.extend(*data);
    }
    out.resize(size, 0);
    out
}

pub fn floats(data: &[u8]) -> Vec<f32> {
    data.as_chunks().0.iter().map(|b| f32::from_le_bytes(*b)).collect()
}

pub fn integers(data: &[u8]) -> Vec<i64> {
    data.as_chunks().0.iter().map(|b| i64::from_le_bytes(*b)).collect()
}

const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const SPREAD: [f32; 3] = [0.229, 0.224, 0.225];

/// RGBA bytes as the three colour planes that picture models read.
pub fn planes(pixels: &[u8]) -> Vec<f32> {
    let pixels = pixels.as_chunks::<4>().0;
    let mut out = Vec::with_capacity(pixels.len() * 3);
    for c in 0..3 {
        let (scale, shift) = (1.0 / 255.0 / SPREAD[c], MEAN[c] / SPREAD[c]);
        out.extend(pixels.iter().map(|p| p[c] as f32 * scale - shift));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn head(name: &str, kind: Kind, dims: &[i64], bytes: i64) -> Head {
        Head { name: name.into(), kind, dims: dims.into(), id: None, bytes }
    }

    #[test]
    fn numbers_arrive_unchanged() {
        let a: Vec<u8> = [1.5f32, -2.0, 3.0].iter().flat_map(|v| v.to_le_bytes()).collect();
        let b: Vec<u8> = [7i64, -8].iter().flat_map(|v| v.to_le_bytes()).collect();
        let body = pack(&[
            (head("a", Kind::Float32, &[3], 12), &a),
            (head("kept", Kind::Float32, &[9], -1), &[]),
            (head("none", Kind::Float32, &[1, 0], 0), &[]),
            (head("b", Kind::Int64, &[2], 16), &b),
        ]);
        let got = unpack(&body).unwrap();
        assert_eq!(floats(got[0].1.unwrap()), [1.5, -2.0, 3.0]);
        assert!(got[1].1.is_none());
        assert_eq!(got[2].1, Some(&[][..]));
        assert_eq!(integers(got[3].1.unwrap()), [7, -8]);
    }

    #[test]
    fn damaged_messages_are_refused() {
        assert!(unpack(&[]).is_none());
        assert!(unpack(&[255, 255, 255, 255, 0]).is_none());
        let body = pack(&[(head("a", Kind::Float32, &[4], 16), &[0; 16])]);
        assert!(unpack(&body[..body.len() - 8]).is_none());
    }

    #[test]
    fn a_picture_becomes_three_planes() {
        let out = planes(&[255, 0, 0, 255, 0, 255, 0, 255]);
        assert_eq!(out.len(), 6);
        assert!((out[0] - (1.0 - 0.485) / 0.229).abs() < 1e-5);
        assert!((out[3] - (1.0 - 0.456) / 0.224).abs() < 1e-5);
        assert!((out[4] + 0.406 / 0.225).abs() < 1e-5);
    }
}
