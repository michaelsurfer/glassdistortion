export const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
out vec2 vUv;

void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uImage;
uniform float uReedCount;
uniform float uStrength;
uniform float uSeam;
uniform float uBlur;
uniform float uSpecular;
uniform float uHqSamples;
uniform float uMirrorX;
uniform float uRotate180;
uniform float uRandomSpecular;
uniform float uSpecularSeed;
uniform float uTime;
uniform float uDistribution;
uniform vec2 uTexelSize;

in vec2 vUv;
out vec4 fragColor;

const int MAX_REEDS = 80;
const float NORMAL_SIGMA = 0.2;

// Gaussian weight for one reed center. Used to widen middle reeds.
float gaussianPdf(float position) {
  float exponent = -0.5 * pow((position - 0.5) / NORMAL_SIGMA, 2.0);
  return exp(exponent);
}

// Width of one reed after morphing uniform spacing toward a normal curve.
float getReedWidth(int reedIndex, int reedCount, float gaussianSum) {
  float uniformWidth = 1.0 / float(reedCount);
  float center = (float(reedIndex) + 0.5) / float(reedCount);
  float normalWidth = gaussianPdf(center) / max(gaussianSum, 0.0001);
  return mix(uniformWidth, normalWidth, clamp(uDistribution, 0.0, 1.0));
}

// Find which variable-width reed contains u, plus local 0..1 inside that reed.
void findReed(float u, out float cell, out float local, out float reedStart, out float reedWidth) {
  int reedCount = int(uReedCount + 0.5);
  reedCount = clamp(reedCount, 1, MAX_REEDS);

  float gaussianSum = 0.0;
  for (int i = 0; i < MAX_REEDS; i++) {
    if (i >= reedCount) {
      break;
    }
    float center = (float(i) + 0.5) / float(reedCount);
    gaussianSum += gaussianPdf(center);
  }

  float cursor = 0.0;
  cell = 0.0;
  local = 0.0;
  reedStart = 0.0;
  reedWidth = 1.0 / float(reedCount);

  for (int i = 0; i < MAX_REEDS; i++) {
    if (i >= reedCount) {
      break;
    }

    float width = getReedWidth(i, reedCount, gaussianSum);
    float nextCursor = cursor + width;
    bool isLast = i == reedCount - 1;

    if (u <= nextCursor || isLast) {
      cell = float(i);
      reedStart = cursor;
      reedWidth = max(width, 0.00001);
      local = clamp((u - cursor) / reedWidth, 0.0, 1.0);
      break;
    }

    cursor = nextCursor;
  }
}

// Remap horizontal UV through reeded glass.
// Each flute samples a WIDER source band so features echo / split across ribs.
float refractU(float u, float strength) {
  float cell;
  float local;
  float reedStart;
  float reedWidth;
  findReed(u, cell, local, reedStart, reedWidth);

  // -1..1 across one flute
  float centered = (local - 0.5) * 2.0;

  // Cylindrical lens bend: edges pull harder than the center.
  float bent = sign(centered) * pow(max(abs(centered), 0.0001), mix(1.0, 0.35, strength));

  // How many reed-widths of source content each flute compresses in.
  float spread = mix(1.0, 8.0, strength);

  // Extra sawtooth kick so silhouettes step sideways like real fluted glass.
  float echoKick = centered * strength * 1.35;

  float sourceLocal = 0.5 + bent * 0.5 * spread + echoKick;
  float sourceU = reedStart + sourceLocal * reedWidth;
  return clamp(sourceU, 0.0, 1.0);
}

// Sample the refracted image, with optional horizontal multi-tap blur.
vec4 sampleGlass(vec2 uv) {
  float blurAmount = uBlur;
  float tapsFloat = max(uHqSamples, blurAmount > 0.01 ? 5.0 : 1.0);

  if (tapsFloat < 1.5) {
    float sourceU = refractU(uv.x, uStrength);
    return texture(uImage, vec2(sourceU, uv.y));
  }

  vec4 color = vec4(0.0);
  float totalWeight = 0.0;
  float cell;
  float local;
  float reedStart;
  float reedWidth;
  findReed(uv.x, cell, local, reedStart, reedWidth);
  float radius = blurAmount * reedWidth * 0.55;
  int taps = int(clamp(tapsFloat, 1.0, 9.0));

  for (int i = 0; i < 9; i++) {
    if (i >= taps) {
      break;
    }
    float offset = (float(i) - float(taps - 1) * 0.5) / max(float(taps - 1), 1.0);
    float weight = 1.0 - abs(offset);
    float sampleU = refractU(uv.x + offset * radius, uStrength);
    color += texture(uImage, vec2(sampleU, uv.y)) * weight;
    totalWeight += weight;
  }

  return color / max(totalWeight, 0.0001);
}

// Cheap 0..1 hash used to pick a stable random color per reed.
float hash11(float value) {
  return fract(sin(value) * 43758.5453123);
}

// Convert HSV to RGB for bright specular highlight colors.
vec3 hsvToRgb(vec3 hsv) {
  vec3 rgb = clamp(
    abs(mod(hsv.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0,
    0.0,
    1.0
  );
  rgb = rgb * rgb * (3.0 - 2.0 * rgb);
  return hsv.z * mix(vec3(1.0), rgb, hsv.y);
}

void main() {
  vec2 uv = vUv;

  // Optional 180 rotation used by still-image preview/export.
  if (uRotate180 > 0.5) {
    uv = vec2(1.0 - uv.x, 1.0 - uv.y);
  }

  // Mirror for front-facing camera live preview.
  if (uMirrorX > 0.5) {
    uv.x = 1.0 - uv.x;
  }

  vec4 color = sampleGlass(uv);

  float cell;
  float local;
  float reedStart;
  float reedWidth;
  findReed(uv.x, cell, local, reedStart, reedWidth);

  float centered = local - 0.5;
  float edge = abs(centered) * 2.0;

  // Dark seams where glass flutes meet.
  float seamMask = pow(edge, 8.0);
  color.rgb *= 1.0 - uSeam * seamMask;

  // Soft highlight along each flute peak.
  float highlight = pow(1.0 - edge, 14.0);
  vec3 highlightColor = vec3(1.0);

  if (uRandomSpecular > 0.5) {
    float hue = hash11(cell * 19.173 + uSpecularSeed * 7.913);
    highlightColor = hsvToRgb(vec3(hue, 0.82, 1.0));

    // Color grows down each reed and slowly travels over time.
    float growPhase = fract(uv.y * 0.85 - uTime * 0.18 + hash11(cell + uSpecularSeed));
    float grow = smoothstep(0.0, 0.28, growPhase) * (1.0 - smoothstep(0.62, 1.0, growPhase));
    highlight *= mix(0.35, 1.55, grow);
  }

  color.rgb += highlightColor * uSpecular * highlight;

  fragColor = vec4(clamp(color.rgb, 0.0, 1.0), 1.0);
}
`
