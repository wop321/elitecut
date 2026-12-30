//! Renders the timeline to a file, with every frame staying on the graphics chip.
//!
//! The page works out what to draw and sends it as steps, see src/engine/export/recorder.ts.
//!
//! POST /export/media?size=       finds a media file by pieces of it, 404 if it is not there
//! POST /export/media/new, /add   takes a copy of one instead
//! POST /export/start             begins, from a Spec, and gives the job's number
//! POST /export/texture?id=       a picture, mask or curve for coming frames
//! POST /export/frames?id=        frames to draw. Answers when there is room for more
//! POST /export/audio?id=&start=  mixed sound
//! POST /export/finish?id=        no more is coming
//! GET  /export/state?id=         how far it is, and where the file is in the end
//! POST /export/cancel?id=

use crate::{
    engine::{Error, lock},
    gpu::{Gpu, Picture, Values},
    mp4,
    video::{self, Decoded, Format, Writer},
    wire,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{Receiver, SyncSender, sync_channel},
    },
    thread,
    time::Duration,
};
use tauri::http::StatusCode;
use windows::Win32::Graphics::{
    Direct3D11::{D3D11_BIND_SHADER_RESOURCE, D3D11_BOX, D3D11_TEXTURE2D_DESC, ID3D11Texture2D},
    Dxgi::Common::*,
};

/// A page that was closed never says so.
const PATIENCE: Duration = Duration::from_secs(90);
/// Batches of frames that wait to be drawn.
const WAITING: usize = 2;
const PIECES: u64 = 16;
const PIECE: u64 = 4096;
/// Pictures may start slightly early, as files round their times.
const TOLERANCE: i64 = 10_000;

pub struct Folders {
    /// Where the page's own files are.
    pub storage: PathBuf,
    pub temporary: PathBuf,
    pub downloads: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Spec {
    name: String,
    width: u32,
    height: u32,
    fps: f64,
    codec: String,
    quantizer: u64,
    sample_rate: u32,
    audio_bitrate: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Open {
    id: u32,
    media: String,
    mime: String,
    from: i64,
    first: i64,
    width: u32,
    height: u32,
    full_range: bool,
}

#[derive(Deserialize)]
struct Steps {
    close: Vec<u32>,
    open: Vec<Open>,
    video: Vec<(u32, i64)>,
    targets: Vec<(u32, u32, u32)>,
    passes: Vec<(usize, u32, Vec<u32>, Vec<Vec<f32>>)>,
    drop: Vec<u32>,
}

const SHADERS: [&str; 5] = ["draw", "effect", "grade", "mask", "blend"];

struct Upload {
    width: u32,
    height: u32,
    format: DXGI_FORMAT,
    bytes: Vec<u8>,
}

enum Work {
    Frames(Vec<Steps>, HashMap<u32, Stream>),
    Audio(u64, Vec<f32>),
    Finish,
}

#[derive(Clone, Serialize)]
struct Saved {
    name: String,
    size: u64,
}

#[derive(Default)]
struct Job {
    cancelled: AtomicBool,
    frame: AtomicU64,
    uploads: Mutex<HashMap<u32, Upload>>,
    work: Mutex<Option<SyncSender<Work>>>,
    result: OnceLock<Result<Saved, String>>,
    /// Media that was copied for this job alone.
    copies: Mutex<Vec<PathBuf>>,
    /// The graphics device, once it is set up.
    device: OnceLock<Device>,
}

impl Job {
    /// Why it stopped taking work.
    fn why(&self) -> Error {
        // The reason follows shortly after.
        for _ in 0..200 {
            match self.result.get() {
                Some(Err(e)) => return e.clone().into(),
                Some(Ok(_)) => break,
                None => thread::sleep(Duration::from_millis(10)),
            }
        }
        "The export stopped".into()
    }
}

#[derive(Clone)]
struct Device(windows::Win32::Media::MediaFoundation::IMFDXGIDeviceManager);
// SAFETY: Media Foundation shares it between threads by design.
unsafe impl Send for Device {}
unsafe impl Sync for Device {}

#[derive(Clone)]
struct Media {
    path: PathBuf,
    copy: bool,
}

#[derive(Default)]
pub struct Exporter {
    folders: OnceLock<Folders>,
    media: Mutex<HashMap<String, Media>>,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    count: AtomicU64,
}

type Answer = Result<(StatusCode, Vec<u8>), Error>;

impl Exporter {
    pub fn start(&self, folders: Folders) {
        // Copies that an earlier run left behind.
        let _ = fs::remove_dir_all(&folders.temporary);
        let _ = self.folders.set(folders);
    }

    pub fn route(&self, path: &str, find: &dyn Fn(&str) -> Option<String>, body: &[u8]) -> Answer {
        let number = |name: &str| find(name).and_then(|v| v.parse::<u64>().ok()).ok_or("A number is missing");
        let ok = |text: String| Ok((StatusCode::OK, text.into_bytes()));
        let folders = self.folders.get().ok_or("The app is still starting")?;
        match path {
            "media" => {
                return match find_file(&folders.storage, number("size")?, body) {
                    Some(path) => ok(self.add_media(Media { path, copy: false })),
                    None => Ok((StatusCode::NOT_FOUND, vec![])),
                };
            }
            "media/new" => {
                fs::create_dir_all(&folders.temporary)?;
                let path = folders.temporary.join(format!("media-{}", self.next()));
                File::create(&path)?;
                return ok(self.add_media(Media { path, copy: true }));
            }
            "media/add" => {
                let media = lock(&self.media).get(&find("media").unwrap_or_default()).cloned();
                let media = media.filter(|m| m.copy).ok_or("There is no such file")?;
                File::options().append(true).open(media.path)?.write_all(body)?;
                return ok(String::new());
            }
            "start" => {
                let spec: Spec = serde_json::from_slice(body)?;
                let id = self.next();
                let job = Arc::new(Job::default());
                let (send, receive) = sync_channel(WAITING);
                *lock(&job.work) = Some(send);
                let mut jobs = lock(&self.jobs);
                jobs.retain(|_, job| job.result.get().is_none());
                if jobs.is_empty() {
                    self.forget_media();
                }
                jobs.insert(id.clone(), job.clone());
                let downloads = folders.downloads.clone();
                thread::spawn(move || {
                    let run = std::panic::AssertUnwindSafe(|| render(&spec, &job, receive, &downloads));
                    let result = match std::panic::catch_unwind(run) {
                        Ok(done) => done.map_err(|e| e.to_string()),
                        Err(_) => Err("The exporter crashed".into()),
                    };
                    let _ = job.result.set(result);
                    delete(lock(&job.copies).drain(..));
                });
                return ok(id);
            }
            _ => {}
        }

        let job = lock(&self.jobs).get(&find("id").unwrap_or_default()).cloned().ok_or("There is no such export")?;
        if let Some(Err(e)) = job.result.get() {
            return Err(e.clone().into());
        }
        let give = |work| -> Result<(), Error> {
            let sender = lock(&job.work).clone().ok_or("The export has ended")?;
            sender.send(work).map_err(|_| job.why())
        };
        match path {
            "texture" => {
                let (width, height) = (number("width")? as u32, number("height")? as u32);
                let kind = find("kind");
                let mut bytes = if kind.as_deref() == Some("runs") { from_runs(body, width as usize * height as usize * 4)? } else { body.to_vec() };
                let (format, size) = match kind.as_deref() {
                    Some("cells") => (DXGI_FORMAT_R8_UNORM, 1),
                    Some("curve") => (DXGI_FORMAT_R16G16B16A16_FLOAT, 8),
                    _ => {
                        multiply_opacity(&mut bytes);
                        (DXGI_FORMAT_R8G8B8A8_UNORM, 4)
                    }
                };
                if bytes.is_empty() || bytes.len() as u64 != width as u64 * height as u64 * size {
                    return Err("A picture is damaged".into());
                }
                lock(&job.uploads).insert(number("texture")? as u32, Upload { width, height, format, bytes });
                ok(String::new())
            }
            "frames" => {
                let frames: Vec<Steps> = serde_json::from_slice(body)?;
                // Opening a video takes a moment, so it starts before its first frame is due.
                let device = loop {
                    match job.device.get() {
                        Some(device) => break device,
                        None if job.result.get().is_some() => return Err(job.why()),
                        None => thread::sleep(Duration::from_millis(2)),
                    }
                };
                let mut streams = HashMap::new();
                for open in frames.iter().flat_map(|f| &f.open) {
                    let media = lock(&self.media).get(&open.media).cloned().ok_or("A media file is missing")?;
                    if media.copy {
                        lock(&job.copies).push(media.path.clone());
                    }
                    let size = (open.width, open.height);
                    let from = (open.from - open.first).max(0) * 10;
                    let pictures = video::decode(&media.path, &open.mime, from, size, &device.0);
                    let stream = Stream { pictures, first: open.first, size, full_range: open.full_range, current: None, next: None, shown: None, surface: None };
                    streams.insert(open.id, stream);
                }
                give(Work::Frames(frames, streams))?;
                ok(job.frame.load(Ordering::Relaxed).to_string())
            }
            "audio" => {
                give(Work::Audio(number("start")?, wire::floats(body)))?;
                ok(String::new())
            }
            "finish" => {
                give(Work::Finish)?;
                ok(String::new())
            }
            "state" => {
                #[derive(Serialize)]
                struct State {
                    frame: u64,
                    saved: Option<Saved>,
                }
                let saved = job.result.get().and_then(|r| r.clone().ok());
                Ok((StatusCode::OK, serde_json::to_vec(&State { frame: job.frame.load(Ordering::Relaxed), saved })?))
            }
            "cancel" => {
                job.cancelled.store(true, Ordering::Relaxed);
                lock(&job.work).take();
                ok(String::new())
            }
            _ => Ok((StatusCode::NOT_FOUND, vec![])),
        }
    }

    fn next(&self) -> String {
        (self.count.fetch_add(1, Ordering::Relaxed) + 1).to_string()
    }

    fn add_media(&self, media: Media) -> String {
        let id = self.next();
        lock(&self.media).insert(id.clone(), media);
        id
    }

    fn forget_media(&self) {
        for (_, media) in lock(&self.media).drain() {
            if media.copy {
                let _ = fs::remove_file(media.path);
            }
        }
    }
}

fn delete(files: impl Iterator<Item = PathBuf>) {
    for path in files {
        // Its reader may need a moment to let go.
        for _ in 0..50 {
            if fs::remove_file(&path).is_ok() || !path.exists() {
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }
    }
}

/// Finds the page's stored file of this size that has the same pieces.
fn find_file(folder: &Path, size: u64, pieces: &[u8]) -> Option<PathBuf> {
    let same = |path: &Path| -> std::io::Result<bool> {
        let mut file = File::open(path)?;
        let mut rest = pieces;
        for i in 0..PIECES {
            let at = size.saturating_sub(PIECE) * i / (PIECES - 1);
            let mut piece = vec![0; PIECE.min(size - at) as usize];
            file.seek(SeekFrom::Start(at))?;
            file.read_exact(&mut piece)?;
            match rest.strip_prefix(&piece[..]) {
                Some(after) => rest = after,
                None => return Ok(false),
            }
        }
        Ok(rest.is_empty() && size > 0)
    };
    for entry in fs::read_dir(folder).ok()?.flatten() {
        let Ok(about) = entry.metadata() else { continue };
        let path = entry.path();
        if about.is_dir() {
            if let Some(found) = find_file(&path, size, pieces) {
                return Some(found);
            }
        } else if about.len() == size && same(&path).unwrap_or(false) {
            return Some(path);
        }
    }
    None
}

/// Undoes `toRuns` of src/engine/export/recorder.ts: a length, then one pixel for all of it or each pixel.
fn from_runs(runs: &[u8], size: usize) -> Result<Vec<u8>, &'static str> {
    const DAMAGED: &str = "A picture is damaged";
    if size > 8192 * 8192 * 4 {
        return Err(DAMAGED);
    }
    let mut bytes = Vec::with_capacity(size);
    let mut rest = runs;
    while !rest.is_empty() {
        let (head, after) = rest.split_first_chunk::<4>().ok_or(DAMAGED)?;
        let head = u32::from_le_bytes(*head);
        let length = (head & 0x7fff_ffff) as usize * 4;
        if length > size - bytes.len() {
            return Err(DAMAGED);
        }
        if head >> 31 == 1 {
            let (pixel, after) = after.split_first_chunk::<4>().ok_or(DAMAGED)?;
            bytes.extend_from_slice(&pixel.repeat(length / 4));
            rest = after;
        } else {
            bytes.extend_from_slice(after.get(..length).ok_or(DAMAGED)?);
            rest = &after[length..];
        }
    }
    if bytes.len() == size { Ok(bytes) } else { Err(DAMAGED) }
}

fn multiply_opacity(pixels: &mut [u8]) {
    for p in pixels.as_chunks_mut::<4>().0 {
        let a = p[3] as u32;
        for c in &mut p[..3] {
            *c = ((*c as u32 * a + 127) / 255) as u8;
        }
    }
}

/// A clip's video, read forwards.
struct Stream {
    pictures: Receiver<Result<Decoded, String>>,
    first: i64,
    size: (u32, u32),
    full_range: bool,
    current: Option<Decoded>,
    next: Option<Decoded>,
    /// Time of the picture that is in the surface.
    shown: Option<i64>,
    surface: Option<Surface>,
}

struct Surface {
    copy: ID3D11Texture2D,
    planes: [Option<crate::gpu::View>; 2],
    picture: Picture,
}

impl Stream {
    /// Puts the picture for `time` in the surface.
    fn show(&mut self, gpu: &Gpu, time: i64) -> Result<(), Error> {
        let time = (time - self.first) * 10 + TOLERANCE;
        loop {
            if self.next.is_none() {
                // It ends when there are no more pictures, and the last one stays.
                self.next = self.pictures.recv().ok().transpose()?;
            }
            match &self.next {
                Some(next) if self.current.is_none() || next.time <= time => self.current = self.next.take(),
                _ => break,
            }
        }
        let current = self.current.as_ref().ok_or("A video has no pictures")?;
        if self.shown == Some(current.time) {
            return Ok(());
        }
        let (width, height) = self.size;
        let surface = match &self.surface {
            Some(surface) => surface,
            None => {
                let mut about = D3D11_TEXTURE2D_DESC::default();
                unsafe { current.texture.GetDesc(&mut about) };
                if about.Format != DXGI_FORMAT_NV12 {
                    return Err("A video has more than 8 bits per color".into());
                }
                let copy = gpu.texture(width, height, DXGI_FORMAT_NV12, D3D11_BIND_SHADER_RESOURCE, None)?;
                let planes = [Some(gpu.view(&copy, DXGI_FORMAT_R8_UNORM)?), Some(gpu.view(&copy, DXGI_FORMAT_R8G8_UNORM)?)];
                self.surface.insert(Surface { copy, planes, picture: gpu.picture(width, height)? })
            }
        };
        let area = D3D11_BOX { right: width, bottom: height, back: 1, ..Default::default() };
        unsafe { gpu.ctx.CopySubresourceRegion(&surface.copy, 0, 0, 0, 0, &current.texture, current.slice, Some(&area)) };
        let mut values = Values::default();
        values[0][0] = 1.0;
        values[1][0] = self.full_range as u8 as f32;
        let to = surface.picture.target.as_ref().expect("drawable");
        gpu.pass("toRgb", &values, &surface.planes, to, self.size, false);
        self.shown = Some(current.time);
        Ok(())
    }
}

fn render(spec: &Spec, job: &Job, work: Receiver<Work>, downloads: &Path) -> Result<Saved, Error> {
    video::begin()?;
    let gpu = Gpu::new()?;
    let device = video::share(&gpu)?;
    let _ = job.device.set(Device(device.clone()));
    let part = free_name(downloads, &spec.name, ".part");
    let done = draw_all(spec, job, work, &gpu, &device, &part).and_then(|()| {
        let mut path = free_name(downloads, &spec.name, "");
        if mp4::index_first(&part, &path).unwrap_or(false) {
            fs::remove_file(&part)?;
        } else {
            // Renaming would replace a file that has appeared since.
            path = free_name(downloads, &spec.name, "");
            fs::rename(&part, &path)?;
        }
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        Ok(Saved { name, size: fs::metadata(&path)?.len() })
    });
    if done.is_err() {
        let _ = fs::remove_file(&part);
    }
    done
}

fn draw_all(
    spec: &Spec,
    job: &Job,
    work: Receiver<Work>,
    gpu: &Gpu,
    device: &windows::Win32::Media::MediaFoundation::IMFDXGIDeviceManager,
    part: &Path,
) -> Result<(), Error> {
    let format = Format {
        width: spec.width,
        height: spec.height,
        fps: spec.fps,
        codec: &spec.codec,
        quantizer: spec.quantizer,
        sample_rate: spec.sample_rate,
        audio_bitrate: spec.audio_bitrate,
    };
    let writer = Writer::new(part, &format, device)?;
    let size = (spec.width, spec.height);
    let canvas = gpu.picture(size.0, size.1)?;
    let canvas_target = canvas.target.as_ref().expect("drawable");
    let mut streams: HashMap<u32, Stream> = HashMap::new();
    let mut pictures: HashMap<u32, Picture> = HashMap::new();
    let cancelled = || job.cancelled.load(Ordering::Relaxed);

    loop {
        let next = work.recv_timeout(PATIENCE).map_err(|_| "Export cancelled")?;
        let (frames, opened) = match next {
            Work::Finish => break,
            Work::Audio(start, sound) => {
                writer.audio(start, &sound)?;
                continue;
            }
            Work::Frames(frames, opened) => (frames, opened),
        };
        streams.extend(opened);
        for steps in frames {
            if cancelled() {
                return Err("Export cancelled".into());
            }
            for id in &steps.close {
                streams.remove(id);
            }
            for (id, time) in steps.video {
                streams.get_mut(&id).ok_or("A video is not open")?.show(gpu, time)?;
            }
            for (id, width, height) in steps.targets {
                pictures.insert(id, gpu.picture(width, height)?);
            }
            gpu.clear(canvas_target);
            for (shader, out, textures, rows) in steps.passes {
                let shader = SHADERS.get(shader).ok_or("An unknown effect")?;
                let mut views = Vec::new();
                for id in textures {
                    if id != 0 && !pictures.contains_key(&id) && let Some(u) = lock(&job.uploads).remove(&id) {
                        pictures.insert(id, gpu.upload(u.width, u.height, u.format, &u.bytes)?);
                    }
                    let video = || streams.get(&id)?.surface.as_ref().map(|s| &s.picture);
                    let picture = pictures.get(&id).or_else(video);
                    if picture.is_none() && id != 0 {
                        return Err("A picture is missing".into());
                    }
                    views.push(picture.map(|p| p.view.clone()));
                }
                let mut values = Values::default();
                for (to, from) in values.iter_mut().zip(&rows) {
                    for (to, from) in to.iter_mut().zip(from) {
                        *to = *from;
                    }
                }
                if out == 0 {
                    gpu.pass(shader, &values, &views, canvas_target, size, true);
                } else {
                    let to = pictures.get(&out).ok_or("A picture is missing")?;
                    gpu.pass(shader, &values, &views, to.target.as_ref().ok_or("Not drawable")?, (to.width, to.height), false);
                }
            }
            for id in steps.drop {
                pictures.remove(&id);
                lock(&job.uploads).remove(&id);
            }

            let (sample, texture, slice) = writer.picture(&cancelled)?;
            let mut values = Values::default();
            values[0][0] = 1.0;
            let from = [Some(canvas.view.clone())];
            gpu.pass("luma", &values, &from, &gpu.target(&texture, slice, DXGI_FORMAT_R8_UNORM)?, size, false);
            gpu.pass("chroma", &values, &from, &gpu.target(&texture, slice, DXGI_FORMAT_R8G8_UNORM)?, (size.0 / 2, size.1 / 2), false);
            unsafe { gpu.ctx.Flush() };
            writer.video(&sample, job.frame.load(Ordering::Relaxed))?;
            job.frame.fetch_add(1, Ordering::Relaxed);
        }
    }
    if cancelled() {
        return Err("Export cancelled".into());
    }
    writer.finish()?;
    Ok(())
}

/// A path that is not taken yet: "Film.mp4", then "Film (1).mp4".
fn free_name(folder: &Path, name: &str, end: &str) -> PathBuf {
    let plain = |c: char| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '-' } else { c };
    let name: String = name.chars().map(plain).collect();
    let (stem, kind) = name.rsplit_once('.').unwrap_or((&name, "mp4"));
    let numbered = (1..).map(|i| format!("{stem} ({i}).{kind}{end}"));
    let mut names = std::iter::once(format!("{stem}.{kind}{end}")).chain(numbered);
    names.find_map(|name| Some(folder.join(name)).filter(|p| !p.exists())).expect("endless names")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("elitecut-test-{name}-{}", std::process::id()));
        fs::create_dir_all(path.join("deep/er")).unwrap();
        path
    }

    #[test]
    fn stored_files_are_found_by_their_pieces() {
        let path = folder("find");
        let data: Vec<u8> = (0..300_000u32).map(|i| (i * 7 % 251) as u8).collect();
        let mut other = data.clone();
        other[0] = 99;
        fs::write(path.join("a"), &other).unwrap();
        fs::write(path.join("deep/er/b"), &data).unwrap();
        let size = data.len();
        let pieces: Vec<u8> = (0..16).map(|i| (size - 4096) * i / 15).flat_map(|at| data[at..at + 4096].to_vec()).collect();
        assert_eq!(find_file(&path, size as u64, &pieces), Some(path.join("deep/er/b")));
        assert_eq!(find_file(&path, size as u64, &pieces[1..]), None);
        fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn exports_never_replace_a_file_or_leave_the_folder() {
        let path = folder("names");
        assert_eq!(free_name(&path, "Film.mp4", ""), path.join("Film.mp4"));
        fs::write(path.join("Film.mp4"), "x").unwrap();
        assert_eq!(free_name(&path, "Film.mp4", ""), path.join("Film (1).mp4"));
        assert_eq!(free_name(&path, "../../Film.mp4", ""), path.join("..-..-Film.mp4"));
        fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn runs_become_the_same_picture() {
        let words = |w: &[u32]| w.iter().flat_map(|w| w.to_le_bytes()).collect::<Vec<u8>>();
        let runs = words(&[0x8000_0005, 7, 2, 1, 2, 0x8000_0001, 9]);
        assert_eq!(from_runs(&runs, 32).unwrap(), words(&[7, 7, 7, 7, 7, 1, 2, 9]));
        assert!(from_runs(&runs, 28).is_err() && from_runs(&runs, 36).is_err());
        assert!(from_runs(&runs[..runs.len() - 2], 32).is_err());
        assert!(from_runs(&words(&[0x7fff_ffff, 1]), 32).is_err());
    }

    /// Two seconds of nothing but a picture and a tone.
    fn export(codec: &str, sample_rate: u32) -> (PathBuf, Result<Saved, Error>) {
        let path = folder(&format!("export-{codec}-{sample_rate}"));
        let (width, height) = (640, 360);
        let spec = Spec { name: "Film.mp4".into(), width, height, fps: 30.0, codec: codec.into(), quantizer: 22, sample_rate, audio_bitrate: 128_000 };
        let job = Job::default();
        let bytes = [200, 40, 40, 255].repeat((width * height) as usize);
        lock(&job.uploads).insert(1, Upload { width, height, format: DXGI_FORMAT_R8G8B8A8_UNORM, bytes });
        let (send, receive) = sync_channel(3);
        let frames = (0..60).map(|i| {
            let half = (i + 1) as f32 / 60.0;
            let values = vec![vec![0.0, 0.0], vec![0.0, 0.0], vec![half, half], vec![1.0], vec![1.0], vec![1.0], vec![1.0, 0.0, 1.0, 0.0]];
            Steps { close: vec![], open: vec![], video: vec![], targets: vec![], passes: vec![(0, 0, vec![1], values)], drop: vec![] }
        });
        send.send(Work::Frames(frames.collect(), HashMap::new())).unwrap();
        if sample_rate > 0 {
            send.send(Work::Audio(0, vec![0.1; sample_rate as usize * 4])).unwrap();
        }
        send.send(Work::Finish).unwrap();
        let saved = render(&spec, &job, receive, &path);
        (path, saved)
    }

    #[test]
    fn a_film_is_saved_whole() {
        for (codec, sample_rate) in [("avc", 48_000), ("avc", 0), ("hevc", 44_100)] {
            let (path, saved) = export(codec, sample_rate);
            let saved = saved.unwrap_or_else(|e| panic!("{codec} {sample_rate}: {e}"));
            let film = fs::read(path.join(&saved.name)).unwrap();
            assert_eq!(film.len() as u64, saved.size);
            let find = |name: &[u8]| film.windows(4).position(|w| w == name).unwrap();
            assert!(find(b"moov") < find(b"mdat"), "it cannot start playing before it is all there");
            assert_eq!(fs::read_dir(&path).unwrap().filter(|e| e.as_ref().unwrap().path().is_file()).count(), 1);
            // Reading it back shows that the index points at real pictures.
            let device = video::share(&Gpu::new().unwrap()).unwrap();
            let pictures = video::decode(&path.join(&saved.name), "video/mp4", 0, (640, 360), &device);
            let times: Vec<i64> = pictures.iter().map(|p| p.expect(codec).time).collect();
            assert_eq!(times.len(), 60);
            assert!(times[59].abs_diff(19_666_667) < 10_000, "{}", times[59]);
            fs::remove_dir_all(path).unwrap();
        }
    }
}
