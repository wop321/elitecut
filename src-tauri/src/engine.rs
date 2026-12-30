//! Runs the AI models natively, which a browser cannot do with a processor's widest instructions.
//!
//! GET  /            says the engine is here
//! GET  /model?key=  whether a model is loaded
//! POST /load?key=   loads one: the length of its graph (8 bytes), the graph, then its weights
//! POST /run?key=    runs one, see wire.rs. With &want=a,b only those results are sent back and
//!                   the others stay here, to be used by id in a later run
//!      /export/     see export.rs

use crate::{
    export::Exporter,
    wire::{self, Head, Kind},
};
use ort::{
    environment::Environment,
    session::{Session, SessionInputValue},
    value::{DynValue, Tensor, TensorElementType},
};
use std::{
    borrow::Cow,
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError},
    thread,
    time::{Duration, Instant},
};
use tauri::{
    Url,
    http::{Method, Request, Response, StatusCode, header},
};

/// Results kept, so a picture that was read once is not sent back for every question about it.
const KEPT: usize = 40;
/// Memory is given back once nobody has used the engine for this long.
const IDLE: Duration = Duration::from_secs(5 * 60);

pub type Error = Box<dyn std::error::Error + Send + Sync>;

#[derive(Default)]
struct Kept {
    values: HashMap<String, Arc<DynValue>>,
    order: VecDeque<String>,
    count: u64,
}

#[derive(Default)]
pub struct Engine {
    /// ONNX Runtime, once it has started, or none if it could not.
    runtime: OnceLock<Option<Environment>>,
    models: Mutex<HashMap<String, Arc<Mutex<Session>>>>,
    kept: Mutex<Kept>,
    used: Mutex<Option<Instant>>,
    pub exporter: Exporter,
}

/// A run that failed must not stop later ones.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn allowed(origin: &str) -> bool {
    origin == "http://tauri.localhost" || (cfg!(debug_assertions) && origin == "http://localhost:5173")
}

impl Engine {
    /// Opens ONNX Runtime from the file that comes with the app.
    pub fn start(self: &Arc<Self>, library: PathBuf) {
        let engine = Arc::downgrade(self);
        let this = self.clone();
        thread::spawn(move || {
            this.runtime.get_or_init(|| {
                let start = || Ok::<_, Error>(ort::init_from(&library)?.with_telemetry(false).build()?);
                start().inspect_err(|e| eprintln!("ONNX Runtime could not start: {e}")).ok()
            });
            drop(this);
            while let Some(engine) = engine.upgrade() {
                let mut used = lock(&engine.used);
                if used.is_some_and(|at| at.elapsed() > IDLE) {
                    *used = None;
                    lock(&engine.models).clear();
                    *lock(&engine.kept) = Kept::default();
                }
                drop(used);
                drop(engine);
                thread::sleep(Duration::from_secs(30));
            }
        });
    }

    pub fn answer(&self, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        let origin = request.headers().get(header::ORIGIN).and_then(|o| o.to_str().ok()).unwrap_or("").to_owned();
        let (status, body) = if !allowed(&origin) {
            (StatusCode::FORBIDDEN, vec![])
        } else if let Some(path) = request.uri().path().strip_prefix("/export/") {
            self.export(path, &request).unwrap_or_else(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string().into_bytes()))
        } else if let Some(runtime) = self.runtime.wait() {
            *lock(&self.used) = Some(Instant::now());
            self.route(runtime, &request)
                .unwrap_or_else(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string().into_bytes()))
        } else {
            (StatusCode::SERVICE_UNAVAILABLE, vec![])
        };
        let mut reply = Response::builder().status(status).header(header::CACHE_CONTROL, "no-store");
        if allowed(&origin) {
            reply = reply.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        }
        reply.body(body).expect("plain headers")
    }

    fn export(&self, path: &str, request: &Request<Vec<u8>>) -> Result<(StatusCode, Vec<u8>), Error> {
        let url = Url::parse(&request.uri().to_string())?;
        let find = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        self.exporter.route(path, &find, request.body())
    }

    fn route(&self, runtime: &Environment, request: &Request<Vec<u8>>) -> Result<(StatusCode, Vec<u8>), Error> {
        let url = Url::parse(&request.uri().to_string())?;
        let find = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        let key = find("key").unwrap_or_default();
        let model = lock(&self.models).get(&key).cloned();
        let is = |yes: bool| (if yes { StatusCode::OK } else { StatusCode::NOT_FOUND }, vec![]);
        Ok(match (request.method(), url.path()) {
            (&Method::GET, "/" | "") => (StatusCode::OK, b"{\"engine\":\"elitecut\"}".to_vec()),
            (&Method::GET, "/model") => is(model.is_some()),
            (&Method::POST, "/load") => {
                if model.is_none() {
                    let session = load(runtime, request.body())?;
                    lock(&self.models).insert(key, Arc::new(Mutex::new(session)));
                }
                is(true)
            }
            (&Method::POST, "/run") => match model {
                Some(model) => match self.run(&model, request.body(), find("want"))? {
                    Some(result) => (StatusCode::OK, result),
                    // Something it refers to is gone.
                    None => (StatusCode::CONFLICT, vec![]),
                },
                None => is(false),
            },
            _ => is(false),
        })
    }

    fn run(&self, model: &Mutex<Session>, body: &[u8], want: Option<String>) -> Result<Option<Vec<u8>>, Error> {
        enum Input {
            Sent(DynValue),
            Kept(Arc<DynValue>),
        }
        let mut inputs = Vec::new();
        for (head, data) in wire::unpack(body).ok_or("The request is damaged")? {
            let value = match (data, head.id) {
                (Some(data), _) => Input::Sent(match head.kind {
                    Kind::Float32 => Tensor::from_array((head.dims, wire::floats(data)))?.into_dyn(),
                    Kind::Int64 => Tensor::from_array((head.dims, wire::integers(data)))?.into_dyn(),
                    Kind::Picture => Tensor::from_array((head.dims, wire::planes(data)))?.into_dyn(),
                }),
                (None, Some(id)) => match lock(&self.kept).values.get(&id) {
                    Some(value) => Input::Kept(value.clone()),
                    None => return Ok(None),
                },
                _ => return Err("A value has no data".into()),
            };
            inputs.push((head.name, value));
        }
        let views: Vec<(Cow<str>, SessionInputValue)> = inputs
            .iter()
            .map(|(name, value)| {
                let value = match value {
                    Input::Sent(value) => value,
                    Input::Kept(value) => value.as_ref(),
                };
                (Cow::from(name.as_str()), SessionInputValue::from(value))
            })
            .collect();

        let results: Vec<(String, Arc<DynValue>)> = {
            let mut session = lock(model);
            let outputs = session.run(views)?;
            outputs.into_iter().map(|(name, value)| (name.to_owned(), Arc::new(value))).collect()
        };
        let mut reply = Vec::new();
        for (name, value) in &results {
            let send = want.as_ref().is_none_or(|want| want.split(',').any(|w| w == name));
            let (kind, dims, data) = numbers(value)?;
            let id = want.is_some().then(|| self.keep(value.clone()));
            let bytes = if send { data.len() as i64 } else { -1 };
            reply.push((Head { name: name.clone(), kind, dims, id, bytes }, if send { data } else { &[] }));
        }
        Ok(Some(wire::pack(&reply)))
    }

    fn keep(&self, value: Arc<DynValue>) -> String {
        let mut kept = lock(&self.kept);
        kept.count += 1;
        let id = kept.count.to_string();
        kept.values.insert(id.clone(), value);
        kept.order.push_back(id.clone());
        if kept.order.len() > KEPT
            && let Some(oldest) = kept.order.pop_front()
        {
            kept.values.remove(&oldest);
        }
        id
    }
}

fn load(runtime: &Environment, body: &[u8]) -> Result<Session, Error> {
    let (size, rest) = body.split_first_chunk::<8>().ok_or("The model is damaged")?;
    let (graph, weights) =
        rest.split_at_checked(usize::try_from(u64::from_le_bytes(*size))?).ok_or("The model is damaged")?;
    let threads = thread::available_parallelism().map_or(1, |n| n.get() / 2).clamp(1, 8);
    let mut builder = Session::builder(runtime)?.with_intra_threads(threads).map_err(|e| e.to_string())?;
    if !weights.is_empty() {
        let name = weights_name(graph).ok_or("The model does not name its weights")?;
        builder =
            builder.with_external_initializer_file_in_memory(name, weights.into()).map_err(|e| e.to_string())?;
    }
    Ok(builder.commit_from_memory(graph)?)
}

/// The graph names the file that its weights are in.
fn weights_name(graph: &[u8]) -> Option<String> {
    const END: &[u8] = b".onnx_data";
    let end = graph.windows(END.len()).position(|w| w == END)?;
    let plain = |b: &u8| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-';
    let start = graph[..end].iter().rposition(|b| !plain(b)).map_or(0, |i| i + 1);
    String::from_utf8(graph[start..end + END.len()].to_vec()).ok()
}

fn numbers(value: &DynValue) -> Result<(Kind, Vec<i64>, &[u8]), Error> {
    fn bytes<T>(data: &[T]) -> &[u8] {
        // SAFETY: only used with f32 and i64, which have no gaps between their bytes.
        unsafe { std::slice::from_raw_parts(data.as_ptr().cast(), size_of_val(data)) }
    }
    Ok(if *value.data_type() == TensorElementType::Int64 {
        let (dims, data) = value.try_extract_tensor::<i64>()?;
        (Kind::Int64, dims.to_vec(), bytes(data))
    } else {
        let (dims, data) = value.try_extract_tensor::<f32>()?;
        (Kind::Float32, dims.to_vec(), bytes(data))
    })
}
