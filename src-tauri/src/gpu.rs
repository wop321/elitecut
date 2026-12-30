//! Direct3D: textures, shaders and drawing.

use std::{collections::HashMap, ffi::c_void};
use windows::{
    Win32::{
        Foundation::HMODULE,
        Graphics::{
            Direct3D::{Fxc::D3DCompile, *},
            Direct3D11::*,
            Dxgi::Common::*,
        },
    },
    core::{Interface, PCSTR, Result},
};

pub type View = ID3D11ShaderResourceView;
pub type Target = ID3D11RenderTargetView;

/// A picture that can be read and drawn into.
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub view: View,
    pub target: Option<Target>,
}

pub struct Gpu {
    pub device: ID3D11Device,
    pub ctx: ID3D11DeviceContext,
    shaders: HashMap<&'static str, ID3D11PixelShader>,
    values: ID3D11Buffer,
    blend: ID3D11BlendState,
}

/// Rows of numbers for a shader.
pub type Values = [[f32; 4]; 12];

fn compile(name: &str, kind: &str) -> Result<Vec<u8>> {
    let source = include_str!("shaders.hlsl");
    let (name, kind) = (format!("{name}\0"), format!("{kind}\0"));
    let (mut code, mut errors) = (None, None);
    let bytes = |blob: ID3DBlob| unsafe {
        std::slice::from_raw_parts(blob.GetBufferPointer().cast::<u8>(), blob.GetBufferSize()).to_vec()
    };
    let done = unsafe {
        D3DCompile(source.as_ptr().cast(), source.len(), None, None, None, PCSTR(name.as_ptr()), PCSTR(kind.as_ptr()), 0, 0, &mut code, Some(&mut errors))
    };
    if let (Err(e), Some(text)) = (&done, errors) {
        return Err(windows::core::Error::new(e.code(), String::from_utf8_lossy(&bytes(text))));
    }
    done?;
    Ok(bytes(code.expect("compiled")))
}

impl Gpu {
    pub fn new() -> Result<Self> {
        unsafe {
            let (mut device, mut ctx) = (None, None);
            let flags = D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT;
            D3D11CreateDevice(None, D3D_DRIVER_TYPE_HARDWARE, HMODULE::default(), flags, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut ctx))?;
            let (device, ctx) = (device.expect("device"), ctx.expect("context"));
            // The decoders and the encoder use it from their own threads.
            let _ = ctx.cast::<ID3D11Multithread>()?.SetMultithreadProtected(true);

            let mut shaders = HashMap::new();
            for name in ["draw", "effect", "grade", "mask", "blend", "toRgb", "luma", "chroma"] {
                let mut shader = None;
                device.CreatePixelShader(&compile(name, "ps_5_0")?, None, Some(&mut shader))?;
                shaders.insert(name, shader.expect("shader"));
            }
            let mut corners = None;
            device.CreateVertexShader(&compile("corners", "vs_5_0")?, None, Some(&mut corners))?;
            let mut sampler = None;
            let desc = D3D11_SAMPLER_DESC {
                Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
                AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
                AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
                AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
                MaxLOD: f32::MAX,
                ..Default::default()
            };
            device.CreateSamplerState(&desc, Some(&mut sampler))?;
            let mut values = None;
            let desc = D3D11_BUFFER_DESC {
                ByteWidth: size_of::<Values>() as u32,
                BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                ..Default::default()
            };
            device.CreateBuffer(&desc, None, Some(&mut values))?;
            let values = values.expect("buffer");
            // Colours are already multiplied by their opacity.
            let mut desc = D3D11_BLEND_DESC::default();
            desc.RenderTarget[0] = D3D11_RENDER_TARGET_BLEND_DESC {
                BlendEnable: true.into(),
                SrcBlend: D3D11_BLEND_ONE,
                DestBlend: D3D11_BLEND_INV_SRC_ALPHA,
                BlendOp: D3D11_BLEND_OP_ADD,
                SrcBlendAlpha: D3D11_BLEND_ONE,
                DestBlendAlpha: D3D11_BLEND_INV_SRC_ALPHA,
                BlendOpAlpha: D3D11_BLEND_OP_ADD,
                RenderTargetWriteMask: D3D11_COLOR_WRITE_ENABLE_ALL.0 as u8,
            };
            let mut blend = None;
            device.CreateBlendState(&desc, Some(&mut blend))?;
            // Turned corners must not be skipped as if seen from behind.
            let mut both_sides = None;
            let desc = D3D11_RASTERIZER_DESC {
                FillMode: D3D11_FILL_SOLID,
                CullMode: D3D11_CULL_NONE,
                DepthClipEnable: true.into(),
                ..Default::default()
            };
            device.CreateRasterizerState(&desc, Some(&mut both_sides))?;

            ctx.RSSetState(both_sides.as_ref());
            ctx.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
            ctx.VSSetShader(corners.as_ref(), None);
            ctx.PSSetSamplers(0, Some(&[sampler]));
            ctx.VSSetConstantBuffers(0, Some(&[Some(values.clone())]));
            ctx.PSSetConstantBuffers(0, Some(&[Some(values.clone())]));
            Ok(Self { device, ctx, shaders, values, blend: blend.expect("blend") })
        }
    }

    pub fn texture(&self, width: u32, height: u32, format: DXGI_FORMAT, bind: D3D11_BIND_FLAG, data: Option<(&[u8], u32)>) -> Result<ID3D11Texture2D> {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: format,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: bind.0 as u32,
            ..Default::default()
        };
        let data = data.map(|(bytes, row)| {
            assert!(bytes.len() >= row as usize * height as usize);
            D3D11_SUBRESOURCE_DATA { pSysMem: bytes.as_ptr().cast(), SysMemPitch: row, SysMemSlicePitch: 0 }
        });
        let mut out = None;
        unsafe { self.device.CreateTexture2D(&desc, data.as_ref().map(|d| d as *const _), Some(&mut out))? };
        Ok(out.expect("texture"))
    }

    pub fn view(&self, texture: &ID3D11Texture2D, format: DXGI_FORMAT) -> Result<View> {
        let desc = D3D11_SHADER_RESOURCE_VIEW_DESC {
            Format: format,
            ViewDimension: D3D11_SRV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_SHADER_RESOURCE_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_SRV { MostDetailedMip: 0, MipLevels: 1 } },
        };
        let mut out = None;
        unsafe { self.device.CreateShaderResourceView(texture, Some(&desc), Some(&mut out))? };
        Ok(out.expect("view"))
    }

    pub fn target(&self, texture: &ID3D11Texture2D, slice: u32, format: DXGI_FORMAT) -> Result<Target> {
        let desc = D3D11_RENDER_TARGET_VIEW_DESC {
            Format: format,
            ViewDimension: D3D11_RTV_DIMENSION_TEXTURE2DARRAY,
            Anonymous: D3D11_RENDER_TARGET_VIEW_DESC_0 {
                Texture2DArray: D3D11_TEX2D_ARRAY_RTV { MipSlice: 0, FirstArraySlice: slice, ArraySize: 1 },
            },
        };
        let mut out = None;
        unsafe { self.device.CreateRenderTargetView(texture, Some(&desc), Some(&mut out))? };
        Ok(out.expect("target"))
    }

    /// An empty picture to draw into.
    pub fn picture(&self, width: u32, height: u32) -> Result<Picture> {
        let format = DXGI_FORMAT_R8G8B8A8_UNORM;
        let texture = self.texture(width, height, format, D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET, None)?;
        Ok(Picture { width, height, view: self.view(&texture, format)?, target: Some(self.target(&texture, 0, format)?) })
    }

    /// A picture from its bytes.
    pub fn upload(&self, width: u32, height: u32, format: DXGI_FORMAT, bytes: &[u8]) -> Result<Picture> {
        let texture = self.texture(width, height, format, D3D11_BIND_SHADER_RESOURCE, Some((bytes, bytes.len() as u32 / height)))?;
        Ok(Picture { width, height, view: self.view(&texture, format)?, target: None })
    }

    pub fn clear(&self, target: &Target) {
        unsafe { self.ctx.ClearRenderTargetView(target, &[0.0, 0.0, 0.0, 1.0]) };
    }

    /// Draws over `to`, or replaces what is in it.
    pub fn pass(&self, shader: &str, values: &Values, from: &[Option<View>], to: &Target, size: (u32, u32), over: bool) {
        let area = D3D11_VIEWPORT { Width: size.0 as f32, Height: size.1 as f32, MaxDepth: 1.0, ..Default::default() };
        let mut views: [Option<View>; 4] = Default::default();
        views[..from.len()].clone_from_slice(from);
        let blend = over.then_some(&self.blend);
        unsafe {
            self.ctx.UpdateSubresource(&self.values, 0, None, values.as_ptr().cast::<c_void>(), 0, 0);
            // A texture cannot be read while it is drawn into.
            self.ctx.PSSetShaderResources(0, Some(&[None, None, None, None]));
            self.ctx.OMSetRenderTargets(Some(&[Some(to.clone())]), None);
            self.ctx.OMSetBlendState(blend, None, u32::MAX);
            self.ctx.PSSetShaderResources(0, Some(&views));
            self.ctx.PSSetShader(&self.shaders[shader], None);
            self.ctx.RSSetViewports(Some(&[area]));
            self.ctx.Draw(4, 0);
        }
    }
}
