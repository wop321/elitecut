/**
 * Guesses how an unknown English word sounds, letter by letter. Runs the small network
 * "graphemes_to_phonemes_en_us" by PeterReid (Apache-2.0): one encoder and one decoder layer.
 */
const LETTERS = "____AIOWYbdfhijklmnpstuvwz'-.BCDEFGHJKLMNPQRSTUVXZacegoqrxy";
const SOUNDS = '____AIOWYbdfhijklmnpstuvwzæðŋɑɔəɛɜɡɪɹɾʃʊʌʒʔʤʧˈˌθᵊᵻ';
const SIZE = 128;
const LONGEST = 64;
const START = 1;
const END = 2;

type Rows = Float32Array[];

function softmax(x: Float32Array) {
  const top = x.reduce((a, b) => Math.max(a, b), -Infinity);
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] = Math.exp(x[i] - top);
  for (let i = 0; i < x.length; i++) x[i] /= sum;
  return x;
}

function gelu(x: number) {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const tail =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-z * z);
  return x >= 0 ? x * (1 - tail / 2) : (x * tail) / 2;
}

/** `file` is the network in the safetensors format. */
export function createSpeller(file: Uint8Array<ArrayBuffer>) {
  const headLength = Number(new DataView(file.buffer).getBigUint64(0, true));
  const head = JSON.parse(new TextDecoder().decode(file.subarray(8, 8 + headLength))) as Record<
    string,
    { data_offsets: [number, number] }
  >;
  const weights = (name: string) => {
    const [from, to] = head[name].data_offsets;
    return new Float32Array(file.slice(8 + headLength + from, 8 + headLength + to).buffer);
  };
  const linear = (name: string) => {
    const w = weights(`${name}.weight`);
    const bias = weights(`${name}.bias`);
    return (x: Float32Array) =>
      bias.map((b, row) => {
        let sum = b;
        for (let i = 0; i < x.length; i++) sum += w[row * x.length + i] * x[i];
        return sum;
      });
  };
  const norm = (name: string) => {
    const w = weights(`${name}.weight`);
    const bias = weights(`${name}.bias`);
    return (x: Float32Array) => {
      const mean = x.reduce((a, b) => a + b, 0) / x.length;
      const spread = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / x.length + 1e-5);
      return x.map((v, i) => ((v - mean) / spread) * w[i] + bias[i]);
    };
  };
  const attention = (name: string) => {
    const [q, k, v, out] = ['q_proj', 'k_proj', 'v_proj', 'out_proj'].map((p) => linear(`${name}.${p}`));
    return {
      memory: (rows: Rows) => ({ keys: rows.map(k), values: rows.map(v) }),
      look(x: Float32Array, { keys, values }: { keys: Rows; values: Rows }) {
        const query = q(x);
        const share = softmax(
          Float32Array.from(keys, (key) => key.reduce((sum, a, i) => sum + a * query[i], 0) / Math.sqrt(SIZE)),
        );
        const mix = new Float32Array(SIZE);
        values.forEach((value, i) => {
          for (let j = 0; j < SIZE; j++) mix[j] += share[i] * value[j];
        });
        return out(mix);
      },
    };
  };
  const add = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i]);
  const shared = weights('model.shared.weight');
  const bias = weights('final_logits_bias');
  const side = (name: 'encoder' | 'decoder') => {
    const layer = `model.${name}.layers.0`;
    const places = weights(`model.${name}.embed_positions.weight`);
    const first = norm(`model.${name}.layernorm_embedding`);
    const [grow, shrink, last] = [linear(`${layer}.fc1`), linear(`${layer}.fc2`), norm(`${layer}.final_layer_norm`)];
    return {
      self: attention(`${layer}.self_attn`),
      selfNorm: norm(`${layer}.self_attn_layer_norm`),
      embed: (id: number, at: number) =>
        first(shared.slice(id * SIZE, (id + 1) * SIZE).map((v, i) => v + places[(at + 2) * SIZE + i])),
      finish: (x: Float32Array) => last(add(x, shrink(grow(x).map(gelu)))),
    };
  };
  const encoder = side('encoder');
  const decoder = side('decoder');
  const cross = attention('model.decoder.layers.0.encoder_attn');
  const crossNorm = norm('model.decoder.layers.0.encoder_attn_layer_norm');

  const spell = (word: string) => {
    const ids = [START, ...[...word].map((c) => LETTERS.indexOf(c, 4)).filter((i) => i > 3), END];
    const read = ids.map(encoder.embed);
    const heard = encoder.self.memory(read);
    const source = cross.memory(read.map((x) => encoder.finish(encoder.selfNorm(add(x, encoder.self.look(x, heard))))));
    const past: { keys: Rows; values: Rows } = { keys: [], values: [] };
    let sounds = '';
    for (let id = START, at = 0; at < LONGEST - 1; at++) {
      const x = decoder.embed(id, at);
      const own = decoder.self.memory([x]);
      past.keys.push(...own.keys);
      past.values.push(...own.values);
      const a = decoder.selfNorm(add(x, decoder.self.look(x, past)));
      const b = decoder.finish(crossNorm(add(a, cross.look(a, source))));
      const scores = bias.map((s, i) => {
        let sum = s;
        for (let j = 0; j < SIZE; j++) sum += shared[i * SIZE + j] * b[j];
        return sum;
      });
      id = scores.indexOf(Math.max(...scores));
      if (id === END) break;
      if (id > 3) sounds += SOUNDS[id] ?? '';
    }
    return sounds;
  };
  const known = new Map<string, string>();
  return (word: string) => {
    if (!known.has(word)) {
      const pieces = word.match(new RegExp(`.{1,${LONGEST - 2}}`, 'gs')) ?? [];
      known.set(word, pieces.map(spell).join(''));
    }
    return known.get(word)!;
  };
}
