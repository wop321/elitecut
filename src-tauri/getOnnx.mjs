// Fetches ONNX Runtime, the library that the Rust engine runs models with.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NAME = 'onnxruntime-win-x64-1.31.1';
const SHA256 = '5869e26bb25314375f2d5ef1877e3ea06b1543d6c710e6e4a1ec2f7177ab4b2c';
const lib = join(import.meta.dirname, 'lib');
const dll = join(lib, 'onnxruntime.dll');

if (!existsSync(dll)) {
  console.log(`Downloading ${NAME}`);
  const reply = await fetch(`https://github.com/microsoft/onnxruntime/releases/download/v1.31.1/${NAME}.zip`);
  if (!reply.ok) throw new Error(`The download failed (${reply.status})`);
  const zip = Buffer.from(await reply.arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== SHA256) throw new Error('The download is damaged');
  mkdirSync(lib, { recursive: true });
  const file = join(lib, 'onnx.zip');
  writeFileSync(file, zip);
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(tar, ['-xf', file, '-C', lib]);
  copyFileSync(join(lib, NAME, 'lib', 'onnxruntime.dll'), dll);
  copyFileSync(join(lib, NAME, 'LICENSE'), join(lib, 'onnxruntime-LICENSE.txt'));
  rmSync(join(lib, NAME), { recursive: true });
  rmSync(file);
}
