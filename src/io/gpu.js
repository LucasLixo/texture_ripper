// Runs custom WGSL filters with WebGPU.
import { userLine, wrapShader } from '../core/shader.js';

let devicePromise = null;
const pipelines = new Map();

async function open() {
  // Without a secure context (plain http, some file viewers) the API does not exist.
  if (!navigator.gpu) throw new Error(window.isSecureContext ? 'errorGpuApi' : 'errorGpuContext');
  // Some systems only offer the compatibility level or a software adapter.
  let adapter = null;
  for (const options of [{}, { featureLevel: 'compatibility' }, { forceFallbackAdapter: true }]) {
    adapter ??= await navigator.gpu.requestAdapter(options);
  }
  if (!adapter) throw new Error('errorGpu');
  const device = await adapter.requestDevice();
  device.lost.then(() => {
    devicePromise = null;
    pipelines.clear();
  });
  return device;
}

function getDevice() {
  devicePromise ??= open().catch((error) => {
    devicePromise = null;
    throw error;
  });
  return devicePromise;
}

async function build(device, code) {
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ code: wrapShader(code) });
  const info = await module.getCompilationInfo();
  const errors = info.messages
    .filter((m) => m.type === 'error')
    .map((m) => `${userLine(m.lineNum)}:${m.linePos} ${m.message}`);
  const pipeline = errors.length
    ? null
    : device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex_main' },
        fragment: { module, entryPoint: 'fragment_main', targets: [{ format: 'rgba8unorm' }] },
      });
  const failure = await device.popErrorScope();
  if (errors.length) throw new Error(errors.join('\n'));
  if (failure) throw new Error(failure.message);
  return pipeline;
}

// Compiles `code`; rejects with "line:column message" lines when it has errors.
export async function compile(code) {
  const device = await getDevice();
  let pipeline = pipelines.get(code);
  if (!pipeline) {
    pipeline = await build(device, code);
    pipelines.set(code, pipeline);
  }
  return { device, pipeline };
}

// Returns a filtered copy of { data, width, height }.
export async function runShader(code, image, amount) {
  const { device, pipeline } = await compile(code);
  const { data, width, height } = image;
  const size = [width, height];
  const texture = (usage) => device.createTexture({ size, format: 'rgba8unorm', usage });
  const input = texture(GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: input }, data, { bytesPerRow: width * 4 }, size);
  const output = texture(GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC);

  const uniforms = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(uniforms, 0, new Float32Array([width, height, amount, 0]));

  // Only the bindings the shader actually uses exist in an automatic layout.
  const used = [
    { binding: 0, resource: { buffer: uniforms } },
    { binding: 1, resource: input.createView() },
    { binding: 2, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
  ];
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: used,
  });

  // Rows of a texture copy are aligned to 256 bytes.
  const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
  const readback = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{ view: output.createView(), loadOp: 'clear', storeOp: 'store' }],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.draw(3);
  pass.end();
  encoder.copyTextureToBuffer({ texture: output }, { buffer: readback, bytesPerRow }, size);
  device.queue.submit([encoder.finish()]);

  await readback.mapAsync(GPUMapMode.READ);
  const mapped = new Uint8Array(readback.getMappedRange());
  const result = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    result.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
  }
  for (const resource of [input, output, uniforms, readback]) resource.destroy();
  return { data: result, width, height };
}
