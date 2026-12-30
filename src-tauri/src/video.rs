//! Windows Media Foundation: reading video files and writing the finished one.

use crate::{engine::Error, gpu::Gpu};
use std::{
    ffi::c_void,
    path::Path,
    sync::mpsc::{Receiver, sync_channel},
    thread,
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Graphics::Direct3D11::*,
        Media::MediaFoundation::*,
        System::Com::{COINIT_MULTITHREADED, CoInitializeEx, StructuredStorage::PROPVARIANT},
    },
    core::{GUID, HSTRING, Interface, Result},
};

const VIDEO: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
const ALL: u32 = MF_SOURCE_READER_ALL_STREAMS.0 as u32;

/// Must be called on every thread that uses this module.
pub fn begin() -> Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        MFStartup(MF_VERSION, MFSTARTUP_FULL)
    }
}

fn attributes() -> Result<IMFAttributes> {
    let mut out = None;
    unsafe { MFCreateAttributes(&mut out, 4)? };
    Ok(out.expect("attributes"))
}

const fn pair(high: u32, low: u32) -> u64 {
    (high as u64) << 32 | low as u64
}

pub fn share(gpu: &Gpu) -> Result<IMFDXGIDeviceManager> {
    unsafe {
        let (mut token, mut manager) = (0, None);
        MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
        let manager = manager.expect("manager");
        manager.ResetDevice(&gpu.device, token)?;
        Ok(manager)
    }
}

fn texture_of(sample: &IMFSample) -> Result<(ID3D11Texture2D, u32)> {
    unsafe {
        let buffer: IMFDXGIBuffer = sample.GetBufferByIndex(0)?.cast()?;
        let mut texture: Option<ID3D11Texture2D> = None;
        buffer.GetResource(&ID3D11Texture2D::IID, &mut texture as *mut _ as *mut *mut c_void)?;
        Ok((texture.expect("texture"), buffer.GetSubresourceIndex()?))
    }
}

/// A decoded picture that is still on the graphics chip.
pub struct Decoded {
    /// In 100 ns units, from the first picture.
    pub time: i64,
    pub texture: ID3D11Texture2D,
    pub slice: u32,
    /// Keeps the decoder from using the texture again.
    _sample: IMFSample,
}
// SAFETY: these objects may be used from any thread, and Direct3D was told to expect it.
unsafe impl Send for Decoded {}

struct Shared<T>(T);
// SAFETY: as above.
unsafe impl<T> Send for Shared<T> {}

/// Decodes a file on its own thread, a little ahead of where it is read.
pub fn decode(path: &Path, mime: &str, from: i64, size: (u32, u32), manager: &IMFDXGIDeviceManager) -> Receiver<std::result::Result<Decoded, String>> {
    let (send, receive) = sync_channel(3);
    let (path, mime, manager) = (path.to_owned(), mime.to_owned(), Shared(manager.clone()));
    thread::spawn(move || {
        let manager = manager;
        let mut give = |picture| send.send(Ok(picture)).is_ok();
        if let Err(e) = read(&path, &mime, from, size, &manager.0, &mut give) {
            let _ = send.send(Err(format!("A video could not be read: {e}")));
        }
    });
    receive
}

fn read(path: &Path, mime: &str, from: i64, size: (u32, u32), manager: &IMFDXGIDeviceManager, give: &mut dyn FnMut(Decoded) -> bool) -> std::result::Result<(), Error> {
    begin()?;
    unsafe {
        let file = MFCreateFile(MF_ACCESSMODE_READ, MF_OPENMODE_FAIL_IF_NOT_EXIST, MF_FILEFLAGS_NONE, &HSTRING::from(path))?;
        // Stored media has no file extension to go by.
        file.cast::<IMFAttributes>()?.SetString(&MF_BYTESTREAM_CONTENT_TYPE, &HSTRING::from(mime))?;
        let options = attributes()?;
        options.SetUnknown(&MF_SOURCE_READER_D3D_MANAGER, manager)?;
        options.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1)?;
        let reader = MFCreateSourceReaderFromByteStream(&file, &options)?;
        reader.SetStreamSelection(ALL, false)?;
        reader.SetStreamSelection(VIDEO, true)?;
        let want = MFCreateMediaType()?;
        want.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        want.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
        reader.SetCurrentMediaType(VIDEO, None, &want)?;

        let next = || -> Result<Option<(i64, IMFSample)>> {
            loop {
                let (mut flags, mut time, mut sample) = (0, 0, None);
                reader.ReadSample(VIDEO, 0, None, Some(&mut flags), Some(&mut time), Some(&mut sample))?;
                if let Some(sample) = sample {
                    return Ok(Some((time, sample)));
                }
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    return Ok(None);
                }
            }
        };
        let Some((first, mut sample)) = next()? else { return Err("it has no pictures".into()) };
        let kind = reader.GetCurrentMediaType(VIDEO)?;
        let (width, height) = shown_size(&kind)?;
        if (width, height) != size || width % 2 + height % 2 != 0 {
            return Err(format!("unexpected size {width}x{height}").into());
        }
        let mut time = first;
        // Jumping lands on the key frame before. Short ways are faster without it.
        if from > 5_000_000 {
            reader.SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from(first + from))?;
            match next()? {
                Some(found) => (time, sample) = found,
                None => return Ok(()),
            }
        }
        loop {
            let (texture, slice) = texture_of(&sample)?;
            if !give(Decoded { time: time - first, texture, slice, _sample: sample }) {
                return Ok(());
            }
            match next()? {
                Some(found) => (time, sample) = found,
                None => return Ok(()),
            }
        }
    }
}

/// Size of the picture without the padding that codecs add.
fn shown_size(kind: &IMFMediaType) -> std::result::Result<(u32, u32), Error> {
    unsafe {
        let mut area = MFVideoArea::default();
        let bytes = std::slice::from_raw_parts_mut((&raw mut area).cast::<u8>(), size_of::<MFVideoArea>());
        if kind.GetBlob(&MF_MT_MINIMUM_DISPLAY_APERTURE, bytes, None).is_ok() {
            if area.OffsetX.value != 0 || area.OffsetY.value != 0 {
                return Err("its picture starts off the corner".into());
            }
            return Ok((area.Area.cx as u32, area.Area.cy as u32));
        }
        let size = kind.GetUINT64(&MF_MT_FRAME_SIZE)?;
        Ok(((size >> 32) as u32, size as u32))
    }
}

pub struct Format<'a> {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub codec: &'a str,
    pub quantizer: u64,
    /// 0 for a silent file.
    pub sample_rate: u32,
    pub audio_bitrate: u32,
}

pub struct Writer {
    writer: IMFSinkWriter,
    pool: IMFVideoSampleAllocatorEx,
    video: u32,
    audio: u32,
    fps: f64,
    sample_rate: u32,
}

impl Writer {
    pub fn new(path: &Path, f: &Format, manager: &IMFDXGIDeviceManager) -> std::result::Result<Self, Error> {
        let kind = |subtype| -> Result<IMFMediaType> {
            unsafe {
                let t = MFCreateMediaType()?;
                t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
                t.SetGUID(&MF_MT_SUBTYPE, subtype)?;
                t.SetUINT64(&MF_MT_FRAME_SIZE, pair(f.width, f.height))?;
                // 23.976 and the like are really 24000 / 1001.
                let ntsc = f.fps * 1.001;
                let rate = if f.fps.fract() != 0.0 && (ntsc - ntsc.round()).abs() < 0.002 {
                    pair(ntsc.round() as u32 * 1000, 1001)
                } else {
                    pair((f.fps * 1000.0).round() as u32, 1000)
                };
                t.SetUINT64(&MF_MT_FRAME_RATE, rate)?;
                t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
                t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
                t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
                t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
                t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
                t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
                Ok(t)
            }
        };
        unsafe {
            let options = attributes()?;
            options.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, manager)?;
            options.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1)?;
            options.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1)?;
            options.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
            // It can also put the index first, but damages the file when it does. See mp4.rs.
            let writer = MFCreateSinkWriterFromURL(&HSTRING::from(path), None, &options)?;

            let hevc = f.codec == "hevc";
            let out = kind(if hevc { &MFVideoFormat_HEVC } else { &MFVideoFormat_H264 })?;
            // Only a starting point, as the quality is fixed below.
            out.SetUINT32(&MF_MT_AVG_BITRATE, (f.width as f64 * f.height as f64 * f.fps * 0.1) as u32)?;
            if !hevc {
                out.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            }
            out.SetUINT32(&MF_MT_MAX_KEYFRAME_SPACING, (2.0 * f.fps).round() as u32)?;
            let video = writer.AddStream(&out)?;
            let control = attributes()?;
            control.SetUINT32(&CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_Quality.0 as u32)?;
            control.SetUINT64(&CODECAPI_AVEncVideoEncodeQP, f.quantizer)?;
            let input = kind(&MFVideoFormat_NV12)?;
            writer.SetInputMediaType(video, &input, &control)?;

            let mut audio = 0;
            if f.sample_rate > 0 {
                let sound = |subtype, bits: u32| -> Result<IMFMediaType> {
                    let t = MFCreateMediaType()?;
                    t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
                    t.SetGUID(&MF_MT_SUBTYPE, subtype)?;
                    t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, bits)?;
                    t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, f.sample_rate)?;
                    t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
                    Ok(t)
                };
                let out = sound(&MFAudioFormat_AAC, 16)?;
                out.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, f.audio_bitrate / 8)?;
                audio = writer.AddStream(&out)?;
                let input = sound(&MFAudioFormat_PCM, 16)?;
                input.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
                input.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, f.sample_rate * 4)?;
                writer.SetInputMediaType(audio, &input, None)?;
            }
            writer.BeginWriting()?;

            // Pictures for the encoder. Each comes back when it is done with it.
            let mut pool: Option<IMFVideoSampleAllocatorEx> = None;
            MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, &mut pool as *mut _ as *mut *mut c_void)?;
            let pool = pool.expect("pool");
            pool.SetDirectXManager(manager)?;
            let options = attributes()?;
            options.SetUINT32(&MF_SA_D3D11_BINDFLAGS, (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32)?;
            options.SetUINT32(&MF_SA_D3D11_USAGE, D3D11_USAGE_DEFAULT.0 as u32)?;
            pool.InitializeSampleAllocatorEx(8, 16, &options, &input)?;
            Ok(Self { writer, pool, video, audio, fps: f.fps, sample_rate: f.sample_rate })
        }
    }

    /// A free picture to draw the next frame into, once the encoder has one.
    pub fn picture(&self, cancelled: &dyn Fn() -> bool) -> std::result::Result<(IMFSample, ID3D11Texture2D, u32), Error> {
        let began = Instant::now();
        loop {
            match unsafe { self.pool.AllocateSample() } {
                Err(e) if e.code() == MF_E_SAMPLEALLOCATOR_EMPTY => {
                    if cancelled() || began.elapsed() > Duration::from_secs(20) {
                        return Err("The video encoder stopped".into());
                    }
                    thread::sleep(Duration::from_micros(300));
                }
                other => {
                    let sample = other?;
                    let (texture, slice) = texture_of(&sample)?;
                    return Ok((sample, texture, slice));
                }
            }
        }
    }

    pub fn video(&self, sample: &IMFSample, index: u64) -> Result<()> {
        let at = |i: u64| (i as f64 * 1e7 / self.fps).round() as i64;
        unsafe {
            sample.SetSampleTime(at(index))?;
            sample.SetSampleDuration(at(index + 1) - at(index))?;
            let buffer = sample.GetBufferByIndex(0)?;
            buffer.SetCurrentLength(buffer.GetMaxLength()?)?;
            self.writer.WriteSample(self.video, sample)
        }
    }

    /// `sound` has all of the left channel, then all of the right.
    pub fn audio(&self, start: u64, sound: &[f32]) -> Result<()> {
        let (left, right) = sound.split_at(sound.len() / 2);
        let level = |v: f32| ((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes();
        let bytes: Vec<u8> = left.iter().zip(right).flat_map(|(l, r)| [level(*l), level(*r)]).flatten().collect();
        let at = |frame: u64| (frame * 10_000_000 / self.sample_rate as u64) as i64;
        unsafe {
            let buffer = MFCreateMemoryBuffer(bytes.len() as u32)?;
            let mut place = std::ptr::null_mut();
            buffer.Lock(&mut place, None, None)?;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), place, bytes.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes.len() as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(at(start))?;
            sample.SetSampleDuration(at(start + left.len() as u64) - at(start))?;
            self.writer.WriteSample(self.audio, &sample)
        }
    }

    pub fn finish(self) -> Result<()> {
        unsafe { self.writer.Finalize() }
    }
}
