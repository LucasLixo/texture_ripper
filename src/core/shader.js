// WGSL wrapper around the user code of a custom filter.

export const SHADER_TEMPLATE = `// Custom filter in WGSL. Edit effect() and press Apply.
//   uv     position in the layer, 0..1 from the top left
//   color  color of this pixel (straight alpha)
//   u.size    layer size in pixels
//   u.amount  value of the filter slider, 0..1
//   layer(uv) color of the layer at another position
fn effect(uv: vec2f, color: vec4f) -> vec4f {
  let gray = dot(color.rgb, vec3f(0.299, 0.587, 0.114));
  return vec4f(mix(color.rgb, vec3f(gray), u.amount), color.a);
}
`;

const PREFIX = `struct Uniforms { size: vec2f, amount: f32 }
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;

fn layer(uv: vec2f) -> vec4f {
  return textureSampleLevel(source, smp, uv, 0.0);
}
`;

const SUFFIX = `
@vertex
fn vertex_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fragment_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / u.size;
  return clamp(effect(uv, layer(uv)), vec4f(0.0), vec4f(1.0));
}
`;

export const wrapShader = (code) => `${PREFIX}${code}${SUFFIX}`;

// Line of the user code for a line of the wrapped module (1 based).
export const userLine = (line) => Math.max(1, line - PREFIX.split('\n').length + 1);
