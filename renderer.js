(function () {
  "use strict";

  var C = window.LolaBouquet.constants;
  var TAU = Math.PI * 2;
  var KEY_LEN = Math.sqrt(0.62 * 0.62 + 0.55 * 0.55 + 0.56 * 0.56);
  var KLX = -0.62 / KEY_LEN, KLY = 0.55 / KEY_LEN, KLZ = 0.56 / KEY_LEN;

  var TOKENS = [
    [" ", " ", " "],
    ["(;)", "tulip()", "tulip{}bloom()"],
    ["|;", "stem|", "stem()"],
    [";,", "leaf;", "leaf()"],
    ["*", "*o", "@*"],
    [":;", "wrap=", "paper[]="],
    ["=-", "bow()", "ribbon[]"],
    ["~", "petal", "petal"]
  ];

  var canvas = document.getElementById("stage");
  var stageWrap = document.getElementById("stage-wrap");
  var hudBloom = document.getElementById("hud-bloom");
  var hudLetters = document.getElementById("hud-letters");
  var btnSound = document.getElementById("btn-sound");
  var soundPrompt = document.getElementById("sound-prompt");
  var dedication = document.getElementById("dedication");
  var dedicationText = document.getElementById("dedication-text");
  var bgm = document.getElementById("bgm");

  // Split dedication phrase into staggered animated letter spans ("For my Mubina")
  var dedicationShown = false;
  if (dedicationText) {
    var phrase = dedicationText.textContent || "For my Mubina";
    dedicationText.textContent = "";
    dedicationText.setAttribute("aria-label", phrase);
    for (var dc = 0; dc < phrase.length; dc++) {
      var ch = phrase.charAt(dc);
      var sp = document.createElement("span");
      sp.className = ch === " " ? "dedication-char is-space" : "dedication-char";
      sp.style.setProperty("--d", (dc * 75) + "ms");
      sp.textContent = ch === " " ? "\u00a0" : ch;
      sp.setAttribute("aria-hidden", "true");
      dedicationText.appendChild(sp);
    }
  }
  var prefersReducedMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function setDedicationVisible(show) {
    if (!dedication || dedicationShown === show) return;
    dedicationShown = show;
    dedication.classList.toggle("is-visible", show);
  }
  if (prefersReducedMotion) setDedicationVisible(true);
  var btnReplay = document.getElementById("btn-replay");
  var btnPause = document.getElementById("btn-pause");
  var btnCode = document.getElementById("btn-code");
  var codePanel = document.getElementById("code-panel");
  var codeScroll = document.getElementById("code-scroll");
  var codeOutput = document.getElementById("code-output");

  var gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) {
    hudBloom.textContent = "WebGL2 не поддерживается";
    return;
  }

  function compileShader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error("Shader compile error:", gl.getShaderInfoLog(s), src);
      throw new Error("Shader compile failed");
    }
    return s;
  }

  function createProgram(vsSrc, fsSrc) {
    var p = gl.createProgram();
    gl.attachShader(p, compileShader(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, compileShader(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error("Program link error:", gl.getProgramInfoLog(p));
      throw new Error("Program link failed");
    }
    return p;
  }

  // ---------------------------------------------------------------------------
  // 1. GEOMETRY PASS (Dual MRT RGBA8: Color + Packed 16-bit Depth)
  // ---------------------------------------------------------------------------
  var GEO_VS = `#version 300 es
  precision highp float;

  layout(location = 0) in vec3 aPosC;
  layout(location = 1) in vec3 aPosO;
  layout(location = 2) in vec3 aNrmC;
  layout(location = 3) in vec3 aNrmO;
  layout(location = 4) in vec3 aCol;
  layout(location = 5) in vec4 aMeta; // matId, grow, bend, openTarget
  layout(location = 6) in vec2 aLean; // leanX, leanZ
  layout(location = 7) in vec4 aAnim; // originX, originY, originZ, phase

  uniform mat3 uViewMat;
  uniform float uFocal;
  uniform vec2 uRes;
  uniform float uCenterH;
  uniform vec2 uCenter;
  uniform float uTime;
  uniform float uBreathe;
  uniform vec2 uBreeze;
  uniform float uIsLoose;
  uniform mat3 uPetalRot;
  uniform vec3 uPetalPos;
  uniform float uPetalScale;
  uniform float uPetalShade;

  out vec3 vWorldPos;
  out vec3 vWorldNrm;
  out vec3 vColor;
  flat out float vMat;
  out float vGrow;
  out float vDepth;
  out float vIsLoose;
  out float vVis;

  float easeOutCubic(float t) {
    float i = 1.0 - clamp(t, 0.0, 1.0);
    return 1.0 - i * i * i;
  }

  float easeOutBack(float t) {
    float x = clamp(t, 0.0, 1.0);
    float c1 = 1.70158;
    float c3 = c1 + 1.0;
    float xm1 = x - 1.0;
    return 1.0 + c3 * xm1 * xm1 * xm1 + c1 * xm1 * xm1;
  }

  float easeInOutCubic(float t) {
    float x = clamp(t, 0.0, 1.0);
    float f = -2.0 * x + 2.0;
    return x < 0.5 ? 4.0 * x * x * x : 1.0 - (f * f * f) * 0.5;
  }

  vec3 rotY(vec3 v, float a) {
    float c = cos(a), s = sin(a);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
  }

  void main() {
    float matId = aMeta.x;
    int m = int(matId + 0.5);
    float bend = aMeta.z;
    vec3 orig = aAnim.xyz;
    float ph = aAnim.w;

    vec3 p;
    vec3 n;
    vVis = 1.0;

    if (uIsLoose > 0.5) {
      p = (uPetalRot * aPosC) * uPetalScale + uPetalPos;
      n = normalize(uPetalRot * aNrmC);
      vColor = aCol * uPetalShade;
      vMat = 7.0;
      vGrow = 0.0;
      vIsLoose = 1.0;
    } else {
      vec3 localP = aPosC;
      vec3 localN = aNrmC;

      if (m == 5) {
        // KRAFT WRAP: dramatic spiral origami unfurl expanding from the waist knot (0.0 -> 1.75s)
        float raw = clamp((uTime - ph * 0.45) / 1.45, 0.0, 1.0);
        float e = easeOutCubic(raw);
        float localWave = clamp((uTime - (aMeta.y * 0.72 + ph * 0.35)) / 0.90, 0.0, 1.0);
        float we = easeOutBack(localWave);
        float twist = (1.0 - e) * 0.78 * (0.4 + 0.6 * clamp((aPosC.y - orig.y + 1.8) / 5.5, 0.0, 1.0));
        vec3 rel = aPosC - orig;
        rel.xz *= mix(0.08, 1.0, clamp(we, 0.0, 1.06));
        rel.y *= mix(0.18, 1.0, clamp(e, 0.0, 1.0));
        rel = rotY(rel, twist);
        localP = orig + rel;
        localN = rotY(aNrmC, twist);
        vVis = smoothstep(0.0, 0.08, raw);
      } else if (m == 2 || m == 3) {
        // STEMS & 20 LEAVES: shoot & fan upward out of knot with springy overshoot (0.75 -> 2.45s)
        float tStart = 0.72 + ph * 0.52;
        float raw = clamp((uTime - tStart) / 1.25, 0.0, 1.0);
        float e = easeOutBack(raw);
        float sc = clamp(e, 0.0, 1.08);
        vec3 rel = aPosC - orig;
        // Slight outward fanning bloom as leaves unfurl
        float fan = (m == 3 ? 1.0 : 0.35) * (1.0 - easeOutCubic(raw));
        rel = rotY(rel, fan * 0.28 * sin(ph * 18.0));
        localP = orig + rel * sc;
        localN = normalize(aNrmC);
        localP.x += (aLean.x + uBreeze.x) * bend;
        localP.z += (aLean.y + uBreeze.y) * bend;
        vVis = smoothstep(0.0, 0.06, raw);
      } else if (m == 1) {
        // 12 TULIPS: swell as tight buds around stem tip, then dramatically bloom open in a wave!
        float budStart = 1.45 + ph * 0.85;
        float budRaw = clamp((uTime - budStart) / 0.85, 0.0, 1.0);
        float budScale = max(0.001, easeOutBack(budRaw));
        float bloomStart = 2.05 + ph * 1.10;
        float bloomE = easeInOutCubic(clamp((uTime - bloomStart) / 1.35, 0.0, 1.0));
        float opK = clamp(aMeta.w * bloomE + uBreathe * step(0.1, bloomE), 0.0, 1.10);

        vec3 baseP = mix(aPosC, aPosO, opK);
        vec3 rel = (baseP - orig) * budScale;
        // Subtle twisting bud swirl as it unfurls
        float swirl = (1.0 - easeOutCubic(budRaw)) * 0.55;
        rel = rotY(rel, swirl);
        localP = orig + rel;
        localN = normalize(rotY(mix(aNrmC, aNrmO, opK), swirl));
        localP.x += (aLean.x + uBreeze.x) * bend;
        localP.z += (aLean.y + uBreeze.y) * bend;
        vVis = smoothstep(0.0, 0.06, budRaw);
      } else if (m == 4) {
        // BABY'S BREATH: star-pop open like luminous pearls around each puff center (2.35 -> 4.05s)
        float bStart = 2.35 + ph * 1.45;
        float bRaw = clamp((uTime - bStart) / 0.65, 0.0, 1.0);
        float bScale = max(0.001, easeOutBack(bRaw) * (1.0 + 0.06 * sin(uTime * 2.2 + ph * 20.0)));
        localP = orig + (aPosC - orig) * bScale;
        localP.x += (aLean.x + uBreeze.x) * bend;
        localP.z += (aLean.y + uBreeze.y) * bend;
        vVis = smoothstep(0.0, 0.06, bRaw);
      } else if (m == 6) {
        // PINK SATIN RIBBON: waist cinches -> knot pops -> bow puffs -> tails unfurl with silk wave!
        float ribKind = floor(ph / 10.0 + 0.01);
        float ribSide = mod(ph, 10.0) > 0.5 ? 1.0 : -1.0;
        if (ribKind > 1.5) {
          // Silk tails unfurl downward + continuous living breeze ripple
          float tStart = 3.65 + aMeta.y * 0.45;
          float raw = clamp((uTime - (3.55 + (aMeta.y - 0.62) * 1.6)) / 0.70, 0.0, 1.0);
          float e = easeOutCubic(raw);
          vec3 rel = aPosC - orig;
          float tailLen = clamp((aMeta.y - 0.62) / 0.38, 0.0, 1.0);
          float wave = sin(uTime * 2.4 - tailLen * 4.5 + ribSide * 1.2) * 0.095 * tailLen * tailLen;
          localP = orig + rel * mix(0.12, 1.0, e);
          localP.x += wave * 0.8;
          localP.z += wave * 1.2 + abs(wave) * 0.3;
          vVis = smoothstep(0.0, 0.08, raw);
        } else if (ribKind > 0.5) {
          // Puffy bow loops blossom outward from the center knot
          float raw = clamp((uTime - 3.18) / 0.85, 0.0, 1.0);
          float e = easeOutBack(raw);
          vec3 rel = aPosC - orig;
          rel.x *= clamp(e, 0.01, 1.12);
          rel.y *= clamp(easeOutCubic(raw), 0.05, 1.0);
          rel.z *= clamp(easeOutCubic(raw), 0.15, 1.0);
          localP = orig + rel;
          vVis = smoothstep(0.0, 0.08, raw);
        } else {
          // Waist band & knot ball cinch cleanly
          float raw = clamp((uTime - (2.88 + aMeta.y * 0.70)) / 0.50, 0.0, 1.0);
          float e = easeOutBack(raw);
          localP = orig + (aPosC - orig) * mix(1.38, 1.0, clamp(e, 0.0, 1.08));
          vVis = smoothstep(0.0, 0.06, raw);
        }
      }

      p = uViewMat * localP;
      n = normalize(uViewMat * localN);
      vColor = aCol;
      vMat = matId;
      vGrow = aMeta.y;
      vIsLoose = 0.0;
    }

    float depth = 17.0 - p.z;
    vWorldPos = p;
    vWorldNrm = n;
    vDepth = depth;

    float sx = (uFocal / depth) * p.x;
    float sy = (uFocal / depth) * (p.y - uCenterH);
    vec2 ndc = (vec2(uCenter.x + sx, uCenter.y - sy) / uRes) * 2.0 - 1.0;
    ndc.y = -ndc.y;
    float ndcZ = clamp((depth - 9.0) / 18.0, 0.0, 1.0) * 2.0 - 1.0;
    gl_Position = vec4(ndc * depth, ndcZ * depth, depth);
  }`;

  var GEO_FS = `#version 300 es
  precision highp float;

  in vec3 vWorldPos;
  in vec3 vWorldNrm;
  in vec3 vColor;
  flat in float vMat;
  in float vGrow;
  in float vDepth;
  in float vIsLoose;
  in float vVis;

  uniform float uSunShift;
  uniform vec3 uKeyLight;

  layout(location = 0) out vec4 outColor;
  layout(location = 1) out vec4 outDepth;

  float sstep(float lo, float hi, float x) {
    float t = clamp((x - lo) / (hi - lo), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  void main() {
    if (vVis < 0.02) discard;
    int m = int(vMat + 0.5);

    vec3 viewDir = normalize(vec3(0.0, 0.0, 17.0) - vWorldPos);
    vec3 nrm = normalize(vWorldNrm);
    if (dot(nrm, viewDir) < 0.0) nrm = -nrm;

    float nDotL = dot(nrm, uKeyLight);
    float diffuse = max((nDotL + 0.30) / 1.30, 0.0);
    vec3 halfV = normalize(uKeyLight + viewDir);
    float mirror = max(dot(nrm, halfV), 0.0);

    float shine = 0.08;
    float amb = 0.42;
    if (m == 1) { shine = 0.10; amb = 0.50; }
    else if (m == 2) { shine = 0.08; amb = 0.42; }
    else if (m == 3) { shine = 0.12; amb = 0.36; }
    else if (m == 4) { shine = 0.05; amb = 0.66; }
    else if (m == 5) { shine = 0.08; amb = 0.42; }
    else if (m == 6) { shine = 0.40; amb = 0.50; }
    else if (m == 7) { shine = 0.10; amb = 0.60; }

    float across = vWorldPos.x * 0.80 + vWorldPos.y * 0.60 - vWorldPos.z * 0.25 + uSunShift;
    float sun = sstep(-0.35, 0.35, sin(across * 1.55 + 0.9) + 0.45);
    float transMat = (m == 1 || m == 3 || m == 7) ? 1.0 : 0.0;
    float through = max(-nDotL, 0.0) * transMat;
    float light = (amb + (1.12 - amb) * diffuse + 0.42 * through) * (1.0 - 0.30 * (1.0 - sun));

    vec3 sunTint = mix(vec3(228.0, 184.0, 170.0), vec3(255.0, 232.0, 198.0), sun) / 255.0;
    float spec = mirror > 0.0 ? pow(mirror, 20.0) : 0.0;
    vec3 col = vColor * light * sunTint + vec3(shine * sun * spec);

    // Store HDR color * 0.5 in RGBA8 (preserves highlights up to 2.0 before BRIGHTNESS & tone clamp)
    outColor = vec4(clamp(col * 0.5, 0.0, 1.0), (vMat + 0.5) / 8.0);

    // Pack linear depth ∈ [9, 27] into 16-bit (r, g)
    float dNorm = clamp((vDepth - 9.0) / 18.0, 0.0, 1.0);
    float v16 = dNorm * 65535.0;
    float hi = floor(v16 / 256.0) / 255.0;
    float lo = mod(v16, 256.0) / 255.0;
    outDepth = vec4(hi, lo, vIsLoose, 1.0);
  }`;

  // ---------------------------------------------------------------------------
  // 2. POST-PROCESS PASS (Smooth AA High-Poly Micro-ASCII + Contact AO + Rays)
  // ---------------------------------------------------------------------------
  var POST_VS = `#version 300 es
  precision highp float;
  const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  void main() {
    gl_Position = vec4(P[gl_VertexID], 0.0, 1.0);
  }`;

  var POST_FS = `#version 300 es
  precision highp float;

  uniform sampler2D uColorTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uAtlasTex;
  uniform sampler2D uTokTex;
  uniform vec2 uRes;
  uniform vec2 uCellSize;
  uniform float uTime;
  uniform float uGlyphCount;
  uniform float uMosaicBlend; // 0 = pure silky smooth, 1 = crisp micro-ASCII

  out vec4 fragColor;

  float unpackDepth(vec4 d) {
    if (d.a < 0.5) return 99.0;
    return 9.0 + ((d.r * 255.0 * 256.0 + d.g * 255.0) / 65535.0) * 18.0;
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float sstep(float lo, float hi, float x) {
    float t = clamp((x - lo) / (hi - lo), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  vec3 drawRays(vec2 uv) {
    // Aspect-matched volumetric light shafts from upper left
    float aspect = uRes.y / uRes.x;
    float gy = (1.0 - uv.y) * min(1.8, max(1.0, aspect));
    float gx = uv.x;
    float angle = atan(gy + 0.20, gx + 0.25);
    float fade = sstep(2.0, 0.25, length(vec2(gx + 0.25, gy + 0.20)));
    float halo = exp(-(((gx - 0.5) * (gx - 0.5)) / 0.22 + ((gy - 0.58) * (gy - 0.58)) / 0.34));
    float drift = sin(uTime * 0.42) * 0.14;
    float shafts = 0.5 + 0.30 * sin(angle * 23.0 - 0.891 + drift) + 0.24 * sin(angle * 41.0 + 0.851 - drift * 0.7);
    float shClamped = clamp(shafts, 0.0, 1.0);
    float beams = (shClamped * shClamped) * fade;
    // Warm climax glow pulse as the tulips burst open (2.2s -> 4.5s)
    float ct = (uTime - 3.25) / 1.45;
    float climax = exp(-(ct * ct)) * 0.26;
    float breatheGlow = 0.05 * sin(uTime * 0.9);
    float glow = (0.31 + climax + breatheGlow) * (0.78 * beams + 0.58 * halo);
    vec3 bg = max(glow * vec3(255.0, 176.0, 104.0) / 255.0, vec3(5.0 / 255.0));
    float grain = (hash12(gl_FragCoord.xy + vec2(fract(uTime) * 100.0)) - 0.5) * (3.0 / 255.0);
    return clamp(bg + grain, 0.0, 1.0);
  }

  vec4 shadeSample(vec2 uv) {
    vec4 dSample = texture(uDepthTex, uv);
    if (dSample.a < 0.5) return vec4(0.0);
    vec4 cSample = texture(uColorTex, uv);
    float depth = unpackDepth(dSample);
    bool isLoose = dSample.b > 0.5;
    vec3 col = cSample.rgb * 2.0;

    if (!isLoose) {
      vec2 px = 1.0 / uRes;
      // Smooth 4-neighbor depth-step outline (OUTLINE = 0.52)
      float dU = unpackDepth(texture(uDepthTex, uv + vec2(0.0, px.y * 1.5)));
      float dD = unpackDepth(texture(uDepthTex, uv - vec2(0.0, px.y * 1.5)));
      float dL = unpackDepth(texture(uDepthTex, uv - vec2(px.x * 1.5, 0.0)));
      float dR = unpackDepth(texture(uDepthTex, uv + vec2(px.x * 1.5, 0.0)));
      float minNb = min(min(dU, dD), min(dL, dR));
      float edge = 1.0 - 0.52 * sstep(0.06, 0.35, depth - minNb);

      // Multi-tap soft contact ambient occlusion (OCCLUSION = 0.62)
      float rPx = max(6.0, uRes.x * 0.028);
      float occSum = 0.0;
      float dC = min(depth, 20.0);
      vec2 offs[8] = vec2[8](
        vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
        vec2(0.7, 0.7), vec2(-0.7, 0.7), vec2(0.7, -0.7), vec2(-0.7, -0.7)
      );
      for (int i = 0; i < 8; i++) {
        vec4 s1 = texture(uDepthTex, uv + offs[i] * px * rPx * 0.55);
        float sd1 = s1.b > 0.5 ? 20.0 : min(unpackDepth(s1), 20.0);
        vec4 s2 = texture(uDepthTex, uv + offs[i] * px * rPx);
        float sd2 = s2.b > 0.5 ? 20.0 : min(unpackDepth(s2), 20.0);
        occSum += sd1 + sd2;
      }
      float around = occSum / 16.0;
      float soft = 1.0 - 0.62 * sstep(0.02, 0.85, dC - around);
      col *= soft * edge;
    }

    col *= 1.55;
    float maxCh = max(max(col.r, col.g), max(col.b, 1.0));
    col /= maxCh;
    return vec4(clamp(col, 0.0, 1.0), cSample.a);
  }

  void main() {
    vec2 pxCoord = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec2 uv = gl_FragCoord.xy / uRes;
    vec3 rayBg = drawRays(uv);

    // High-resolution anti-aliased continuous sample (zero stair-stepping!)
    vec2 px = 1.0 / uRes;
    vec4 s0 = shadeSample(uv);
    vec4 s1 = shadeSample(uv + vec2(px.x * 0.45, px.y * 0.45));
    vec4 s2 = shadeSample(uv + vec2(-px.x * 0.45, px.y * 0.45));
    vec4 s3 = shadeSample(uv + vec2(px.x * 0.45, -px.y * 0.45));
    vec4 s4 = shadeSample(uv + vec2(-px.x * 0.45, -px.y * 0.45));

    float cov = ((s0.a > 0.01 ? 1.0 : 0.0) + (s1.a > 0.01 ? 1.0 : 0.0) +
                 (s2.a > 0.01 ? 1.0 : 0.0) + (s3.a > 0.01 ? 1.0 : 0.0) +
                 (s4.a > 0.01 ? 1.0 : 0.0)) * 0.2;

    if (cov < 0.01) {
      fragColor = vec4(rayBg, 1.0);
      return;
    }

    vec3 smoothCol = (s0.rgb + s1.rgb + s2.rgb + s3.rgb + s4.rgb) / max(1.0, cov * 5.0);
    float matA = s0.a > 0.01 ? s0.a : (s1.a > 0.01 ? s1.a : (s2.a > 0.01 ? s2.a : (s3.a > 0.01 ? s3.a : s4.a)));
    int matId = clamp(int(floor(matA * 8.0)), 0, 7);

    // Subtle micro-ASCII texture layered cleanly on top of smooth high-poly geometry
    vec2 cellIdx = floor(pxCoord / uCellSize);
    vec2 cellUV = fract(pxCoord / uCellSize);
    float lum = dot(smoothCol, vec3(0.30, 0.59, 0.11)) * 255.0;
    float tokRow = float(matId * 3 + (lum > 52.0 ? 1 : 0) + (lum > 118.0 ? 1 : 0));

    vec4 tokInfo = texture(uTokTex, vec2(0.03125, (tokRow + 0.5) / 24.0));
    float tokLen = max(1.0, floor(tokInfo.g * 255.0 + 0.5));
    float pos = mod(cellIdx.x + 5.0 * cellIdx.y, tokLen);
    vec4 chEntry = texture(uTokTex, vec2((pos + 0.5) / 16.0, (tokRow + 0.5) / 24.0));
    float chIdx = floor(chEntry.r * 255.0 + 0.5);

    float glyphU = (chIdx + cellUV.x) / uGlyphCount;
    float glyphV = cellUV.y;
    float gMul = texture(uAtlasTex, vec2(glyphU, glyphV)).r;

    // Gentle high-poly blend: keeps silky smooth shading + delicate woven micro-ASCII glyphs
    float gFinal = mix(1.0, gMul, uMosaicBlend);
    vec3 finalRgb = max(rayBg, smoothCol * gFinal);
    fragColor = vec4(mix(rayBg, finalRgb, smoothstep(0.0, 0.65, cov)), 1.0);
  }`;

  // ---------------------------------------------------------------------------
  // 3. DUST SPRITE PASS (70 twinkling .+* glyphs only in empty sky cells)
  // ---------------------------------------------------------------------------
  var DUST_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec4 aDust; // x, y, phase, kind (0,1,2)
  uniform float uTime;
  uniform float uPtSize;
  uniform vec2 uRes;
  out float vAlpha;
  out float vKind;
  out vec2 vUV;
  void main() {
    float x = fract(aDust.x + sin(uTime * 0.35 + aDust.z) * 0.025);
    float y = fract(aDust.y - uTime * (0.018 + mod(aDust.z, 0.022)));
    vUV = vec2(x, 1.0 - y);
    float tw = 0.5 + 0.5 * sin(aDust.z * 2.0 + uTime * 2.1);
    float s = (tw * tw) * sin(3.14159265 * y);
    vAlpha = s;
    vKind = aDust.w;
    gl_Position = vec4(x * 2.0 - 1.0, (1.0 - y) * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = uPtSize * (0.75 + 0.45 * s);
  }`;

  var DUST_FS = `#version 300 es
  precision highp float;
  uniform sampler2D uDepthTex;
  uniform sampler2D uDustTex;
  in float vAlpha;
  in float vKind;
  in vec2 vUV;
  out vec4 fragColor;
  void main() {
    if (vAlpha < 0.04) discard;
    if (texture(uDepthTex, vUV).a > 0.25) discard;
    float u = (vKind + gl_PointCoord.x) / 3.0;
    float a = texture(uDustTex, vec2(u, gl_PointCoord.y)).r * vAlpha;
    if (a < 0.02) discard;
    fragColor = vec4(vec3(255.0, 206.0, 130.0) / 255.0, a);
  }`;

  var geoProg, postProg, dustProg;
  try {
    geoProg = createProgram(GEO_VS, GEO_FS);
    postProg = createProgram(POST_VS, POST_FS);
    dustProg = createProgram(DUST_VS, DUST_FS);
  } catch (err) {
    hudBloom.textContent = "Ошибка WebGL-шейдера";
    return;
  }

  // Build high-poly smooth meshes
  var bMesh = window.LolaBouquet.buildBouquetMesh();
  var pMesh = window.LolaBouquet.buildPetalsMesh();

  function makeVaoForMesh(mesh, isLoose) {
    var vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    function attr(loc, arr, size) {
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    if (!isLoose) {
      attr(0, mesh.posC, 3);
      attr(1, mesh.posO, 3);
      attr(2, mesh.nrmC, 3);
      attr(3, mesh.nrmO, 3);
      attr(4, mesh.col, 3);
      attr(5, mesh.meta, 4);
      attr(6, mesh.lean, 2);
      attr(7, mesh.anim, 4);
    } else {
      var n = mesh.pos.length / 3;
      attr(0, mesh.pos, 3);
      attr(1, mesh.pos, 3);
      attr(2, mesh.nrm, 3);
      attr(3, mesh.nrm, 3);
      attr(4, mesh.col, 3);
      attr(5, new Float32Array(n * 4), 4);
      attr(6, new Float32Array(n * 2), 2);
      attr(7, new Float32Array(n * 4), 4);
    }
    var ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return vao;
  }

  var bouquetVao = makeVaoForMesh(bMesh, false);
  var petalVao = makeVaoForMesh(pMesh, true);
  var emptyVao = gl.createVertexArray();

  // Build GPU ASCII glyph atlas + token index texture
  var charsSet = {};
  for (var mg = 0; mg < TOKENS.length; mg++) {
    for (var tg = 0; tg < 3; tg++) {
      var s0 = TOKENS[mg][tg];
      for (var sc = 0; sc < s0.length; sc++) charsSet[s0.charAt(sc)] = true;
    }
  }
  var CHARS = Object.keys(charsSet).sort();
  var gW = 16, gH = 20;
  var aCanvas = document.createElement("canvas");
  aCanvas.width = CHARS.length * gW;
  aCanvas.height = gH;
  var aCtx = aCanvas.getContext("2d");
  aCtx.fillStyle = "#000";
  aCtx.fillRect(0, 0, aCanvas.width, aCanvas.height);
  aCtx.font = '700 16px "JetBrains Mono", Consolas, monospace';
  aCtx.textAlign = "center";
  aCtx.textBaseline = "middle";
  aCtx.fillStyle = "#fff";
  for (var gi = 0; gi < CHARS.length; gi++) {
    aCtx.fillText(CHARS[gi], gi * gW + gW * 0.5, gH * 0.53);
  }
  var aData = aCtx.getImageData(0, 0, aCanvas.width, aCanvas.height).data;
  var atlasBytes = new Uint8Array(aCanvas.width * aCanvas.height * 4);
  for (var ap = 0; ap < aCanvas.width * aCanvas.height; ap++) {
    var ink = aData[ap * 4] / 255.0;
    var val = Math.round(255 * (C.CELL_FILL + (1.0 - C.CELL_FILL) * ink));
    atlasBytes[ap * 4] = val;
    atlasBytes[ap * 4 + 1] = val;
    atlasBytes[ap * 4 + 2] = val;
    atlasBytes[ap * 4 + 3] = 255;
  }
  var atlasTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, aCanvas.width, aCanvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlasBytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // Token lookup texture (16 × 24 RGBA8)
  var tokBytes = new Uint8Array(16 * 24 * 4);
  for (var tm = 0; tm < 8; tm++) {
    for (var tb = 0; tb < 3; tb++) {
      var row = tm * 3 + tb;
      var tStr = TOKENS[tm][tb];
      for (var cp = 0; cp < 16; cp++) {
        var o = (row * 16 + cp) * 4;
        tokBytes[o] = CHARS.indexOf(tStr.charAt(cp % tStr.length));
        tokBytes[o + 1] = tStr.length;
        tokBytes[o + 3] = 255;
      }
    }
  }
  var tokTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tokTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 24, 0, gl.RGBA, gl.UNSIGNED_BYTE, tokBytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // Dust glyph atlas (3 × 24 × 24)
  var dCanvas = document.createElement("canvas");
  dCanvas.width = 96; dCanvas.height = 32;
  var dCtx = dCanvas.getContext("2d");
  dCtx.font = '400 26px "JetBrains Mono", Consolas, monospace';
  dCtx.textAlign = "center"; dCtx.textBaseline = "middle";
  dCtx.fillStyle = "#fff";
  dCtx.fillText(".", 16, 17);
  dCtx.fillText("+", 48, 17);
  dCtx.fillText("*", 80, 18);
  var dustTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, dustTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dCanvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // Dust buffer (70 twinkling motes)
  var seed = 8;
  function rand() {
    seed = (seed + 0x6d2b79f5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  var dustData = new Float32Array(C.DUST_COUNT * 4);
  for (var di = 0; di < C.DUST_COUNT; di++) {
    dustData[di * 4] = rand();
    dustData[di * 4 + 1] = rand();
    dustData[di * 4 + 2] = rand() * TAU;
    dustData[di * 4 + 3] = Math.floor(rand() * 3);
  }
  var dustVao = gl.createVertexArray();
  gl.bindVertexArray(dustVao);
  var dustBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
  gl.bufferData(gl.ARRAY_BUFFER, dustData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // Dual-MRT Framebuffer (full native Retina resolution)
  var fbo = null, colorTex = null, depthTex = null, depthRb = null;
  var viewW = 1, viewH = 1, physW = 1, physH = 1, dpr = 1;

  function makeFboTex(w, h) {
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function resize() {
    var rect = stageWrap.getBoundingClientRect();
    viewW = Math.max(1, Math.round(rect.width));
    viewH = Math.max(1, Math.round(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    physW = Math.max(1, Math.round(viewW * dpr));
    physH = Math.max(1, Math.round(viewH * dpr));
    canvas.width = physW;
    canvas.height = physH;

    if (fbo) { gl.deleteFramebuffer(fbo); gl.deleteTexture(colorTex); gl.deleteTexture(depthTex); gl.deleteRenderbuffer(depthRb); }
    fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    colorTex = makeFboTex(physW, physH);
    depthTex = makeFboTex(physW, physH);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, depthTex, 0);
    depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, physW, physH);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    var fboStatus = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (fboStatus !== gl.FRAMEBUFFER_COMPLETE) {
      fboReady = false;
      hudBloom.textContent = "Ошибка FBO: " + fboStatus;
    } else {
      fboReady = true;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  var fboReady = false;
  resize();
  window.addEventListener("resize", resize);

  // Uniform locations
  function getU(prog, names) {
    var out = {};
    for (var i = 0; i < names.length; i++) out[names[i]] = gl.getUniformLocation(prog, names[i]);
    return out;
  }
  var uGeo = getU(geoProg, [
    "uViewMat", "uFocal", "uRes", "uCenterH", "uCenter", "uTime", "uBreathe", "uBreeze",
    "uIsLoose", "uPetalRot", "uPetalPos", "uPetalScale", "uPetalShade",
    "uSunShift", "uKeyLight"
  ]);
  var uPost = getU(postProg, [
    "uColorTex", "uDepthTex", "uAtlasTex", "uTokTex", "uRes", "uCellSize", "uTime", "uGlyphCount", "uMosaicBlend"
  ]);
  var uDust = getU(dustProg, ["uTime", "uPtSize", "uRes", "uDepthTex", "uDustTex"]);

  // Live-typing code panel showing bouquet generator source
  var SOURCE_LINES = [
    "frame = flower_frame(axis, rng.uniform(0, TAU))",
    "knots = np.array((0.0, 0.14, 0.42, 0.75, 1.0))",
    "closed = np.array((0.04, 0.25, 0.35, 0.27, 0.08))",
    "opened = closed + loose * (np.array((0.04, 0.29, 0.43, 0.41, 0.35)) - closed)",
    "s = np.linspace(0, 1, int(1.25 * TULIP_HEIGHT / self.spacing))[:, None]",
    "u = np.linspace(-1, 1, int(1.15 / self.spacing))[None]",
    "outline = np.sin(math.pi * (0.15 + 0.62 * s)) ** 0.65 * (1 - s ** 6) ** 0.55",
    "for petal in range(6):",
    "    outer = petal % 2 == 0",
    "    turn, tall, lean, wave = rng.uniform(-0.10, 0.10), rng.uniform(0.93, 1.06), rng.uniform(-0.03, 0.05), rng.uniform(0, TAU)",
    "    angle = TAU * petal / 6 + turn + math.radians(62) * outline * u",
    "    for profile, flare in ((closed, 0.0), (opened, loose)):",
    "        r = np.polyval(np.polyfit(knots, profile, 4), s) * TULIP_WIDTH",
    "        r = r * ((1.07 if outer else 0.90) + 0.060 * u - 0.07 * u ** 2)",
    "        r = r + lean * flare * s ** 2 + 0.020 * np.exp(-(u / 0.10) ** 2) * np.sin(math.pi * s)",
    "        r = r + 0.010 * np.cos(u * 11) * np.sin(math.pi * s)",
    "        r = r + (0.012 * np.sin(5 * u + wave) * np.abs(u) + 0.05 * flare * (1 - u ** 2)) * s ** 5",
    "        height = TULIP_HEIGHT * tall * s * (1.0 if outer else 1.04) - 0.035 * flare * s ** 6",
    "        grids.append(surface_grid(r * np.cos(angle), height, r * np.sin(angle)) * size @ frame)",
    "    border = 0.70 + 0.07 * np.sin(17 * s + wave) + 0.05 * np.sin(31 * s + 2 * wave * np.sign(u)) - 0.30 * smoothstep(0.55, 1.0, s)",
    "    flame = smoothstep(border + 0.20, border - 0.22, np.abs(u))",
    "    color = mix(rgb(PETAL_PALE), rgb(PETAL_PINK), flame * (0.55 + 0.45 * smoothstep(1.0, 0.6, s)))",
    "    heart = np.exp(-(u / (0.48 - 0.22 * s)) ** 2) * smoothstep(0.98, 0.40, s)",
    "    color = mix(color, rgb(PETAL_DEEP), np.clip(0.72 * heart + deep * 0.45 * flame, 0, 1))",
    "    vein = (0.5 + 0.5 * np.cos(u * 14 * (1 - 0.2 * s) + 0.5 * np.sin(5 * s + wave))) ** 3",
    "    color = mix(color, rgb(PETAL_DEEP), 0.30 * vein * flame)",
    "    color = mix(color, rgb(PETAL_PALE), 0.35 * np.exp(-(u / 0.07) ** 2) * smoothstep(0.95, 0.5, s) * smoothstep(0.1, 0.3, s))",
    "    color = mix(color, rgb(PETAL_BASE), 0.85 * smoothstep(0.22, 0.02, s) * np.ones_like(u))",
    "    if not outer:",
    "        color = color * (0.92 - 0.34 * smoothstep(0.35, 0.95, np.abs(u)) * smoothstep(0.98, 0.70, s))[..., None]",
    "    for _ in range(DEW_PER_PETAL if outer else 0):",
    "        ds = (s - rng.uniform(0.25, 0.85)) * TULIP_HEIGHT",
    "        du = (u - rng.uniform(-0.7, 0.7)) * 0.42",
    "        drop = rng.uniform(0.026, 0.040)",
    "        color = mix(color, rgb((255, 255, 255)), 0.92 * np.exp(-(ds ** 2 + du ** 2) / (0.75 * drop) ** 2))",
    "    self._add(path[-1], grids[0], sheet_normals(grids[0]), color, TULIP_M, grids[1], sheet_normals(grids[1]))",
    "# your Abdumannof — high-poly WebGL2 ready"
  ];
  var FULL_CODE = SOURCE_LINES.join("\n");
  var START_LINE = 295;
  function escapeHtml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function highlightLine(line) {
    var re = /(#.*$|\b(?:for|in|if|else|not|range|int)\b|\b(?:np|math|rng|self|rgb|mix|smoothstep|surface_grid|sheet_normals|flower_frame)\b|\b\d+(?:\.\d+)?\b)/g;
    var out = "", last = 0, m;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) out += escapeHtml(line.slice(last, m.index));
      var tok = m[0], cls = "tok-num";
      if (tok.charAt(0) === "#") cls = "tok-cmt";
      else if (/^(for|in|if|else|not|range|int)$/.test(tok)) cls = "tok-kw";
      else if (/^(np|math|rng|self|rgb|mix|smoothstep|surface_grid|sheet_normals|flower_frame)$/.test(tok)) cls = "tok-fn";
      out += '<span class="' + cls + '">' + escapeHtml(tok) + "</span>";
      last = m.index + tok.length;
    }
    if (last < line.length) out += escapeHtml(line.slice(last));
    return out || " ";
  }
  var lastTyped = -1;
  function updateCode(elapsed) {
    if (codePanel.classList.contains("is-collapsed")) return;
    var target = prefersReducedMotion ? FULL_CODE.length : Math.min(FULL_CODE.length, Math.floor((elapsed / 5.0) * FULL_CODE.length));
    if (target === lastTyped) return;
    lastTyped = target;
    var lines = FULL_CODE.slice(0, target).split("\n"), html = "";
    for (var i = 0; i < lines.length; i++) {
      html += '<span class="code-line"><span class="line-no">' + (START_LINE + i) +
        '</span><span class="line-text">' + highlightLine(lines[i]) +
        (i === lines.length - 1 ? '<span class="cursor" aria-hidden="true"></span>' : "") + "</span></span>";
    }
    codeOutput.innerHTML = html;
    codeScroll.scrollTop = codeScroll.scrollHeight;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function smoothstep(lo, hi, x) { var t = clamp((x - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); }
  function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  // Controls & interaction
  var baseYaw = (C.TURN_ANGLE * Math.PI) / 180;
  var basePitch = (C.CAMERA_TILT * Math.PI) / 180;
  var yawOffset = 0, pitchOffset = 0, zoom = 1.0;
  var paused = prefersReducedMotion;
  var isDragging = false, dragX = 0, dragY = 0, userDragged = false;
  var elapsed = prefersReducedMotion ? 5.0 : 0.0;
  var lastNow = performance.now();
  var animStartNow = lastNow;
  var pausedElapsed = 0;

  // Convert large inline data:audio/*;base64 URI to a Blob URL for reliable iOS Safari playback
  if (bgm) {
    var rawAudioSrc = bgm.getAttribute("src") || "";
    if (rawAudioSrc.indexOf("data:") === 0 && rawAudioSrc.indexOf(";base64,") !== -1) {
      try {
        var commaIdx = rawAudioSrc.indexOf(",");
        var semiIdx = rawAudioSrc.indexOf(";");
        var audioMime = rawAudioSrc.slice(5, semiIdx) || "audio/mp4";
        var rawBin = atob(rawAudioSrc.slice(commaIdx + 1));
        var audioBytes = new Uint8Array(rawBin.length);
        for (var ai = 0; ai < rawBin.length; ai++) audioBytes[ai] = rawBin.charCodeAt(ai);
        var blobUrl = URL.createObjectURL(new Blob([audioBytes], { type: audioMime }));
        var sourceEl = document.createElement("source");
        sourceEl.src = blobUrl;
        sourceEl.type = audioMime;
        bgm.removeAttribute("src");
        bgm.appendChild(sourceEl);
        bgm.load();
      } catch (_) {}
    }
  }

  // Background music controller (Adele — Lovesong from reference)
  var TARGET_VOL = 0.95;
  var soundEnabled = true;
  var audioFadeRaf = 0;
  var unlockListenersAttached = false;

  function removeUnlockListeners() {
    if (!unlockListenersAttached) return;
    unlockListenersAttached = false;
    window.removeEventListener("pointerdown", unlockOnGesture);
    window.removeEventListener("click", unlockOnGesture);
    window.removeEventListener("touchend", unlockOnGesture);
    window.removeEventListener("keydown", unlockOnGesture);
  }

  function fadeVolumeTo(target, ms) {
    if (!bgm) return;
    if (audioFadeRaf) cancelAnimationFrame(audioFadeRaf);
    var startVol = bgm.volume;
    var startT = performance.now();
    function step(now) {
      var k = clamp((now - startT) / ms, 0, 1);
      bgm.volume = startVol + (target - startVol) * k;
      if (k < 1) audioFadeRaf = requestAnimationFrame(step);
      else audioFadeRaf = 0;
    }
    audioFadeRaf = requestAnimationFrame(step);
  }

  function updateSoundUI() {
    if (!btnSound) return;
    btnSound.textContent = soundEnabled ? "Звук" : "Без звука";
    btnSound.classList.toggle("is-active", soundEnabled);
    btnSound.setAttribute("aria-pressed", String(soundEnabled));
  }

  function tryPlayBgm(reset) {
    if (!bgm || !soundEnabled) return;
    var wasPlaying = !bgm.paused;
    if (reset) {
      try { bgm.currentTime = 0.05; } catch (_) {}
    } else if (wasPlaying) {
      if (soundPrompt) soundPrompt.classList.add("is-hidden");
      removeUnlockListeners();
      return;
    }
    bgm.muted = false;
    bgm.volume = 0.0;
    var p = bgm.play();
    if (p && typeof p.then === "function") {
      p.then(function () {
        if (soundPrompt) soundPrompt.classList.add("is-hidden");
        removeUnlockListeners();
        fadeVolumeTo(TARGET_VOL, 600);
      }).catch(function () {
        if (soundEnabled && soundPrompt) soundPrompt.classList.remove("is-hidden");
      });
    }
  }

  // Cleanly skip the TikTok outro jingle (measured at 15.15s) on the 17.14s reference clip;
  // if the user replaces lovesong.mp4 with a full studio song (>= 22s), play it straight to the end!
  function updateBgmCleanLoop() {
    if (!bgm || !soundEnabled || bgm.paused) return;
    var dur = bgm.duration;
    if (!dur || !isFinite(dur) || dur >= 22.0) return; // full track plays to completion
    var cur = bgm.currentTime;
    var cutAt = 14.85;
    var fadeStart = 14.30;
    if (cur >= cutAt) {
      try { bgm.currentTime = 0.05; } catch (_) {}
      bgm.volume = 0.05;
      return;
    }
    if (audioFadeRaf) return;
    if (cur >= fadeStart) {
      var kDown = clamp((cutAt - cur) / (cutAt - fadeStart), 0, 1);
      bgm.volume = TARGET_VOL * kDown;
    } else if (cur < 0.65) {
      var kUp = clamp((cur - 0.05) / 0.60, 0, 1);
      bgm.volume = TARGET_VOL * kUp;
    } else if (Math.abs(bgm.volume - TARGET_VOL) > 0.02) {
      bgm.volume = TARGET_VOL;
    }
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    updateSoundUI();
    if (!bgm) return;
    if (soundEnabled) {
      tryPlayBgm(false);
    } else {
      if (audioFadeRaf) { cancelAnimationFrame(audioFadeRaf); audioFadeRaf = 0; }
      bgm.pause();
      if (soundPrompt) soundPrompt.classList.add("is-hidden");
      removeUnlockListeners();
    }
  }

  function unlockOnGesture(e) {
    if (!soundEnabled || !bgm) return;
    if (e && e.target && e.target.closest && (e.target.closest("#btn-sound") || e.target.closest("#sound-prompt"))) return;
    if (bgm.paused) tryPlayBgm(false);
  }

  if (btnSound) btnSound.addEventListener("click", toggleSound);
  if (soundPrompt) {
    soundPrompt.addEventListener("click", function () {
      soundEnabled = true;
      updateSoundUI();
      tryPlayBgm(false);
    });
  }
  if (bgm) {
    // Also guard in background tabs where requestAnimationFrame pauses
    bgm.addEventListener("timeupdate", updateBgmCleanLoop);
    setInterval(updateBgmCleanLoop, 120);
  }
  unlockListenersAttached = true;
  window.addEventListener("pointerdown", unlockOnGesture);
  window.addEventListener("click", unlockOnGesture);
  window.addEventListener("touchend", unlockOnGesture);
  window.addEventListener("keydown", unlockOnGesture);
  tryPlayBgm(false);

  if (paused) { btnPause.textContent = "Играть"; btnPause.setAttribute("aria-pressed", "true"); }
  function replay() {
    elapsed = prefersReducedMotion ? 5.0 : 0.0;
    pausedElapsed = elapsed;
    animStartNow = performance.now();
    yawOffset = 0; pitchOffset = 0; userDragged = false; zoom = 1.0; lastTyped = -1;
    setDedicationVisible(prefersReducedMotion);
    updateCode(elapsed);
    updateBgmCleanLoop();
    if (soundEnabled && bgm) tryPlayBgm(true);
  }
  function togglePause() {
    paused = !paused;
    if (paused) {
      pausedElapsed = elapsed;
    } else {
      animStartNow = performance.now() - pausedElapsed * 1000;
    }
    btnPause.textContent = paused ? "Играть" : "Пауза";
    btnPause.setAttribute("aria-pressed", String(paused));
  }
  function toggleCode() {
    var col = codePanel.classList.toggle("is-collapsed");
    btnCode.classList.toggle("is-active", !col);
    btnCode.setAttribute("aria-pressed", String(!col));
    setTimeout(resize, 240);
    resize();
  }
  btnReplay.addEventListener("click", replay);
  btnPause.addEventListener("click", togglePause);
  btnCode.addEventListener("click", toggleCode);
  window.addEventListener("keydown", function (e) {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (e.key === "r" || e.key === "R" || e.key === "к" || e.key === "К") replay();
    else if (e.key === " " || e.code === "Space") { e.preventDefault(); togglePause(); }
    else if (e.key === "c" || e.key === "C" || e.key === "с" || e.key === "С") toggleCode();
    else if (e.key === "m" || e.key === "M" || e.key === "ь" || e.key === "Ь") toggleSound();
  });
  stageWrap.addEventListener("pointerdown", function (e) {
    if (e.target.closest(".controls")) return;
    isDragging = true; userDragged = true; dragX = e.clientX; dragY = e.clientY;
    stageWrap.setPointerCapture(e.pointerId);
  });
  stageWrap.addEventListener("pointermove", function (e) {
    if (!isDragging) return;
    yawOffset += (e.clientX - dragX) * 0.008;
    pitchOffset = clamp(pitchOffset + (e.clientY - dragY) * 0.006, -0.55, 0.72);
    dragX = e.clientX; dragY = e.clientY;
  });
  function endDrag(e) { isDragging = false; try { stageWrap.releasePointerCapture(e.pointerId); } catch (_) {} }
  stageWrap.addEventListener("pointerup", endDrag);
  stageWrap.addEventListener("pointercancel", endDrag);
  stageWrap.addEventListener("wheel", function (e) {
    e.preventDefault();
    zoom = clamp(zoom * (e.deltaY > 0 ? 0.94 : 1.06), 0.7, 1.65);
  }, { passive: false });

  // Reusable column-major mat3 arrays
  var viewMat = new Float32Array(9);
  var petalRot = new Float32Array(9);

  // Main 60 FPS GPU render loop
  var simTime = 0.0;
  function render(now) {
    if (!fboReady) { requestAnimationFrame(render); return; }
    var dt = Math.min(0.05, Math.max(0, (now - lastNow) * 0.001));
    lastNow = now;
    if (!paused && !prefersReducedMotion) {
      elapsed = (now - animStartNow) * 0.001;
      simTime = elapsed;
    }
    updateCode(elapsed);
    updateBgmCleanLoop();

    var tAnim = prefersReducedMotion ? 10 : elapsed;
    var bloomProg = easeInOutCubic(clamp((tAnim - 2.05) / 1.75, 0, 1));
    // Reveal "For my Mubina" right as the satin ribbon bow finishes tying & bouquet settles
    if (tAnim >= 4.75) setDedicationVisible(true);

    // Cinematic intro camera dolly & sweep (0 -> 5.0s), then dreamy hypnotic figure-8 hero sway!
    var introE = easeInOutCubic(clamp(tAnim / 4.8, 0, 1));
    var introYaw = (1.0 - introE) * (-0.46);
    var introTilt = (1.0 - introE) * (-0.17);
    var introZoom = 1.0 + (1.0 - introE) * 0.22;

    var swayBlend = smoothstep(3.8, 5.5, tAnim);
    var swayYaw = userDragged ? 0 : Math.sin(tAnim * 0.42) * 0.30 * swayBlend + introYaw;
    var swayTilt = userDragged ? 0 : Math.sin(tAnim * 0.28 + 0.6) * 0.065 * swayBlend + introTilt;
    var yaw = baseYaw + swayYaw + yawOffset;
    var tilt = basePitch + swayTilt + pitchOffset;
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(tilt), sx = Math.sin(tilt);

    // GLSL mat3 is column-major: pitch @ yaw
    viewMat[0] = cy;      viewMat[1] = sx * sy;  viewMat[2] = -cx * sy;
    viewMat[3] = 0;       viewMat[4] = cx;       viewMat[5] = sx;
    viewMat[6] = sy;      viewMat[7] = -sx * cy; viewMat[8] = cx * cy;

    var activeZoom = zoom * (userDragged ? 1.0 : introZoom);
    // Subtle vertical lift so "For my Mubina" sits cleanly beneath the ribbon tails with zero overlap
    var fitScale = Math.min(physW / (C.VIEW_WIDTH * 1.10), physH / 10.75) * activeZoom;
    var focal = fitScale * C.CAMERA_DISTANCE;

    // PASS 1: High-poly smooth triangle geometry into dual-MRT FBO
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, physW, physH);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(geoProg);
    gl.uniformMatrix3fv(uGeo.uViewMat, false, viewMat);
    gl.uniform1f(uGeo.uFocal, focal);
    gl.uniform2f(uGeo.uRes, physW, physH);
    gl.uniform1f(uGeo.uCenterH, C.CENTER_HEIGHT);
    gl.uniform2f(uGeo.uCenter, physW * 0.5, physH * 0.430);
    gl.uniform1f(uGeo.uTime, tAnim);
    gl.uniform1f(uGeo.uBreathe, Math.sin(tAnim * 1.15) * 0.11);
    gl.uniform2f(uGeo.uBreeze, Math.sin(tAnim * 0.95) * 0.085, Math.cos(tAnim * 0.72) * 0.065);
    gl.uniform1f(uGeo.uSunShift, C.SUN_SHIFT + Math.sin(tAnim * 0.45) * 0.28);
    gl.uniform3f(uGeo.uKeyLight, KLX, KLY, KLZ);

    // Draw high-poly bouquet mesh (~213,900 triangles!)
    gl.uniform1f(uGeo.uIsLoose, 0.0);
    gl.bindVertexArray(bouquetVao);
    gl.drawElements(gl.TRIANGLES, bMesh.idx.length, gl.UNSIGNED_INT, 0);

    // Draw 55 smooth 3D pink petals:
    // WHIRLPOOL ONLY during the intro bloom (0.0 -> 4.9s), then seamlessly melts into gentle falling petals!
    var vortexMix = 1.0 - smoothstep(3.0, 4.9, tAnim);
    gl.uniform1f(uGeo.uIsLoose, 1.0);
    gl.bindVertexArray(petalVao);
    var items = pMesh.items;
    for (var pi = 0; pi < items.length; pi++) {
      var pt = items[pi];

      // Peaceful post-intro falling-petal drift (left/right sides, gentle sway)
      var lvl = (pt.level + tAnim * pt.speed) % 1.0;
      var driftY = 5.7 - 11.6 * lvl;
      var driftX = pt.home + Math.sin(tAnim * 0.72 + pi) * 0.18;
      var driftZ = pt.depth;

      // Intro 3D conical whirlpool funnel around the emerging bouquet
      var pxP = driftX;
      var pyP = driftY;
      var pzP = driftZ;
      var edgeFade = smoothstep(0.0, 0.04, lvl) * smoothstep(1.0, 0.96, lvl);
      if (vortexMix > 0.005) {
        var u = (pt.vortexY0 + tAnim * pt.vortexFallSpeed) % 1.0;
        var vorY = 4.6 - 9.4 * u;
        var crownFlare = 1.75 * Math.pow(1.0 - u, 1.45);
        var waistPinch = 1.48 + 0.55 * Math.pow(Math.max(0.0, u - 0.62) / 0.38, 1.4);
        var baseR = (waistPinch + crownFlare) * pt.vortexRScale;
        var r = Math.max(1.25, Math.min(4.2, baseR + Math.sin(tAnim * 1.1 + pt.flutterPhase + u * 5.0) * 0.16));
        var angSpeed = (0.95 + 1.25 / Math.pow(r, 0.55));
        var theta = pt.vortexAng0 + tAnim * angSpeed * pt.vortexDir + (1.0 - u) * 2.8;
        var vorX = Math.cos(theta) * r;
        var vorZ = Math.max(-4.4, Math.min(4.4, Math.sin(theta) * r));
        pxP = vorX * vortexMix + driftX * (1.0 - vortexMix);
        pyP = vorY * vortexMix + driftY * (1.0 - vortexMix);
        pzP = vorZ * vortexMix + driftZ * (1.0 - vortexMix);
        edgeFade = Math.max(edgeFade, vortexMix * smoothstep(0.0, 0.06, u) * smoothstep(1.0, 0.92, u));
      }

      var szP = pt.size * edgeFade * (1.0 + vortexMix * 0.25);
      if (szP <= 0.01) continue;
      var ang = pt.angle + tAnim * pt.spinRate * (0.6 + 0.7 * vortexMix);
      var ca = Math.cos(ang), sa = Math.sin(ang), omc = 1 - ca;
      var ax = pt.axis[0], ay = pt.axis[1], az = pt.axis[2];
      // Column-major Rodrigues rotation matrix
      petalRot[0] = ca + ax * ax * omc;      petalRot[1] = ay * ax * omc + az * sa; petalRot[2] = az * ax * omc - ay * sa;
      petalRot[3] = ax * ay * omc - az * sa; petalRot[4] = ca + ay * ay * omc;      petalRot[5] = az * ay * omc + ax * sa;
      petalRot[6] = ax * az * omc + ay * sa; petalRot[7] = ay * az * omc - ax * sa; petalRot[8] = ca + az * az * omc;
      gl.uniformMatrix3fv(uGeo.uPetalRot, false, petalRot);
      gl.uniform3f(uGeo.uPetalPos, pxP, pyP, pzP);
      gl.uniform1f(uGeo.uPetalScale, szP);
      gl.uniform1f(uGeo.uPetalShade, pt.shade);
      gl.drawElements(gl.TRIANGLES, pMesh.idx.length, gl.UNSIGNED_SHORT, 0);
    }

    // PASS 2: Full-screen high-res smooth micro-ASCII mosaic + AO + outline + volumetric rays
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, physW, physH);
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(postProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, colorTex); gl.uniform1i(uPost.uColorTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, depthTex); gl.uniform1i(uPost.uDepthTex, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, atlasTex); gl.uniform1i(uPost.uAtlasTex, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tokTex); gl.uniform1i(uPost.uTokTex, 3);
    gl.uniform2f(uPost.uRes, physW, physH);
    // Ultra-fine silky micro-cells (zero chunky voxel stair-stepping!)
    var cPxW = dpr > 1.2 ? 5.0 : 4.0;
    var cPxH = dpr > 1.2 ? 6.0 : 5.0;
    gl.uniform2f(uPost.uCellSize, cPxW, cPxH);
    gl.uniform1f(uPost.uTime, simTime);
    gl.uniform1f(uPost.uGlyphCount, CHARS.length);
    // Delicate balanced micro-ASCII texture over silky high-poly surface
    gl.uniform1f(uPost.uMosaicBlend, 0.72);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // PASS 3: Twinkling .+* dust glyphs masked cleanly behind bouquet
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(dustProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, depthTex); gl.uniform1i(uDust.uDepthTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, dustTex); gl.uniform1i(uDust.uDustTex, 1);
    gl.uniform1f(uDust.uTime, simTime);
    gl.uniform1f(uDust.uPtSize, Math.round(Math.min(physW, physH) * 0.025));
    gl.uniform2f(uDust.uRes, physW, physH);
    gl.bindVertexArray(dustVao);
    gl.drawArrays(gl.POINTS, 0, C.DUST_COUNT);
    gl.disable(gl.BLEND);

    // Update HUD readout
    var bloomPct = Math.round(bMesh.meanOpen * bloomProg * 100);
    var pctStr = (bloomPct < 10 ? "  " : bloomPct < 100 ? " " : "") + bloomPct + "%";
    hudBloom.textContent = "tulips " + C.TULIP_COUNT + "   bloom " + pctStr;
    hudLetters.textContent = "tris " + bMesh.triCount.toLocaleString("en-US");

    requestAnimationFrame(render);
  }

  updateCode(elapsed);
  requestAnimationFrame(render);
})();
