(function () {
  "use strict";

  var TAU = Math.PI * 2;
  var SEED = 7;

  // Bouquet geometry constants
  var TULIPS = [
    [0.05, -1.05], [-1.00, -0.85], [0.98, -0.72],
    [-1.60, -0.15], [1.55, -0.15], [-0.52, -0.20],
    [0.55, -0.15], [-1.12, 0.62], [1.08, 0.66],
    [0.08, 0.62], [-0.45, 1.25], [0.62, 1.30]
  ];
  var TULIP_HEIGHT = 1.24;
  var TULIP_WIDTH = 1.16;
  var DEW_PER_PETAL = 3;
  var LEAF_COUNT = 14;
  var SPRAY_COUNT = 40;
  var BLOSSOMS_PER_SPRAY = 11;

  var SWAY = 0.05;
  var LEAN = 4.570;
  var BREATH = 0.22;

  var PETAL_COUNT = 55;
  var PETAL_SIZE_MIN = 0.16;
  var PETAL_SIZE_MAX = 0.30;
  var VIEW_WIDTH = 5.7;

  var PETAL_PINK = [246, 112, 146];
  var PETAL_DEEP = [206, 30, 86];
  var PETAL_PALE = [255, 230, 226];
  var PETAL_BASE = [244, 226, 170];
  var STEM_COLOR = [84, 134, 72];
  var LEAF_LIGHT = [142, 198, 102];
  var LEAF_DARK = [20, 62, 32];
  var TWIG_COLOR = [116, 136, 60];
  var BLOSSOM_COLORS = [
    [255, 246, 224],
    [255, 246, 224],
    [236, 150, 168],
    [188, 196, 134]
  ];
  var PAPER_LIGHT = [250, 228, 196];
  var PAPER_DARK = [150, 108, 76];
  var RIBBON_LIGHT = [255, 176, 180];
  var RIBBON_DARK = [176, 78, 92];
  var ANTHER_COLOR = [92, 62, 40];
  var PISTIL_COLOR = [222, 218, 132];

  var EMPTY_M = 0;
  var TULIP_M = 1;
  var STEM_M = 2;
  var LEAF_M = 3;
  var BLOSSOM_M = 4;
  var PAPER_M = 5;
  var RIBBON_M = 6;
  var PETAL_M = 7;

  var KNOT = [0.0, -2.30, 0.0];

  function makeRng(seed) {
    var a = seed >>> 0;
    var spare = null;
    function uniform01() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      random: uniform01,
      uniform: function (lo, hi) { return lo + (hi - lo) * uniform01(); },
      integers: function (n) { return Math.floor(uniform01() * n); },
      normal: function () {
        if (spare !== null) { var v = spare; spare = null; return v; }
        var u1 = Math.max(1e-7, uniform01());
        var u2 = uniform01();
        var mag = Math.sqrt(-2.0 * Math.log(u1));
        spare = mag * Math.sin(TAU * u2);
        return mag * Math.cos(TAU * u2);
      }
    };
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function smoothstep(lo, hi, x) {
    var t = clamp((x - lo) / (hi - lo), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }
  function mixColor(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function norm3(x, y, z) {
    var len = Math.sqrt(x * x + y * y + z * z) || 1e-9;
    return [x / len, y / len, z / len];
  }
  function cross3(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function domeHeight(x, z) {
    return 1.55 - 0.24 * x * x - 0.62 * z;
  }

  function evalLagrange5(xs, ys, x) {
    var sum = 0.0;
    for (var i = 0; i < 5; i++) {
      var num = 1.0, den = 1.0, xi = xs[i];
      for (var j = 0; j < 5; j++) {
        if (i === j) continue;
        num *= x - xs[j];
        den *= xi - xs[j];
      }
      sum += ys[i] * (num / den);
    }
    return sum;
  }

  function flowerFrame(axis, spin) {
    var ref = Math.abs(axis[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
    var s0 = cross3(ref, axis);
    var side = norm3(s0[0], s0[1], s0[2]);
    var other = cross3(side, axis);
    var c = Math.cos(spin), s = Math.sin(spin);
    return [
      [c * side[0] + s * other[0], c * side[1] + s * other[1], c * side[2] + s * other[2]],
      [axis[0], axis[1], axis[2]],
      [c * other[0] - s * side[0], c * other[1] - s * side[1], c * other[2] - s * side[2]]
    ];
  }

  function mulMat(lx, ly, lz, f) {
    return [
      lx * f[0][0] + ly * f[1][0] + lz * f[2][0],
      lx * f[0][1] + ly * f[1][1] + lz * f[2][1],
      lx * f[0][2] + ly * f[1][2] + lz * f[2][2]
    ];
  }

  function bezier(pts, n) {
    var out = new Array(n);
    var p0 = pts[0], p1 = pts[1], p2 = pts[2], p3 = pts[3];
    for (var i = 0; i < n; i++) {
      var t = n > 1 ? i / (n - 1) : 0;
      var mt = 1 - t;
      var b0 = mt * mt * mt, b1 = 3 * t * mt * mt, b2 = 3 * t * t * mt, b3 = t * t * t;
      out[i] = [
        b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
        b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
        b0 * p0[2] + b1 * p1[2] + b2 * p2[2] + b3 * p3[2]
      ];
    }
    return out;
  }

  function pathLength(path) {
    var sum = 0;
    for (var i = 1; i < path.length; i++) {
      var dx = path[i][0] - path[i - 1][0], dy = path[i][1] - path[i - 1][1], dz = path[i][2] - path[i - 1][2];
      sum += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    return sum;
  }

  function resample(path, n) {
    var m = path.length;
    var out = new Array(n);
    for (var i = 0; i < n; i++) {
      var pos = (n > 1 ? i / (n - 1) : 0) * (m - 1);
      var k = Math.min(m - 2, Math.floor(pos));
      var f = pos - k;
      var a = path[k], b = path[k + 1];
      out[i] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    }
    return out;
  }

  function sheetNormals(grid, rows, cols, wrapCol) {
    var nrm = new Float32Array(rows * cols * 3);
    for (var r = 0; r < rows; r++) {
      var rP = r === 0 ? 0 : r - 1;
      var rN = r === rows - 1 ? rows - 1 : r + 1;
      var rDiv = (r === 0 || r === rows - 1) ? 1.0 : 2.0;
      for (var c = 0; c < cols; c++) {
        var cP = wrapCol ? (c - 1 + cols) % cols : (c === 0 ? 0 : c - 1);
        var cN = wrapCol ? (c + 1) % cols : (c === cols - 1 ? cols - 1 : c + 1);
        var cDiv = wrapCol ? 2.0 : ((c === 0 || c === cols - 1) ? 1.0 : 2.0);
        var iRP = (rP * cols + c) * 3, iRN = (rN * cols + c) * 3;
        var iCP = (r * cols + cP) * 3, iCN = (r * cols + cN) * 3;
        var dRx = (grid[iRN] - grid[iRP]) / rDiv;
        var dRy = (grid[iRN + 1] - grid[iRP + 1]) / rDiv;
        var dRz = (grid[iRN + 2] - grid[iRP + 2]) / rDiv;
        var dCx = (grid[iCN] - grid[iCP]) / cDiv;
        var dCy = (grid[iCN + 1] - grid[iCP + 1]) / cDiv;
        var dCz = (grid[iCN + 2] - grid[iCP + 2]) / cDiv;
        var nx = dRy * dCz - dRz * dCy;
        var ny = dRz * dCx - dRx * dCz;
        var nz = dRx * dCy - dRy * dCx;
        var len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1e-9;
        var o = (r * cols + c) * 3;
        nrm[o] = nx / len; nrm[o + 1] = ny / len; nrm[o + 2] = nz / len;
      }
    }
    return nrm;
  }

  function interpProfile(profile, t) {
    if (profile.length === 1) return profile[0];
    var s = t * (profile.length - 1);
    var k = Math.min(profile.length - 2, Math.floor(s));
    return profile[k] + (profile[k + 1] - profile[k]) * (s - k);
  }

  // Dynamic typed mesh builder (zero GC thrash)
  function MeshBuilder(maxVerts, maxTris) {
    this.posC = new Float32Array(maxVerts * 3);
    this.posO = new Float32Array(maxVerts * 3);
    this.nrmC = new Float32Array(maxVerts * 3);
    this.nrmO = new Float32Array(maxVerts * 3);
    this.col = new Float32Array(maxVerts * 3);
    this.meta = new Float32Array(maxVerts * 4); // matId, grow, bend, itemOpen
    this.lean = new Float32Array(maxVerts * 2); // leanX, leanZ
    this.anim = new Float32Array(maxVerts * 4); // originX, originY, originZ, phase
    this.idx = new Uint32Array(maxTris * 3);
    this.vCount = 0;
    this.iCount = 0;
    this.maxVerts = maxVerts;
    this.maxTris = maxTris;
  }

  MeshBuilder.prototype.addVert = function (cX, cY, cZ, oX, oY, oZ, ncX, ncY, ncZ, noX, noY, noZ, r, g, b, matId, grow, bend, opTarget, leanX, leanZ, origX, origY, origZ, phase) {
    var v = this.vCount++;
    var v3 = v * 3;
    this.posC[v3] = cX; this.posC[v3 + 1] = cY; this.posC[v3 + 2] = cZ;
    this.posO[v3] = oX; this.posO[v3 + 1] = oY; this.posO[v3 + 2] = oZ;
    this.nrmC[v3] = ncX; this.nrmC[v3 + 1] = ncY; this.nrmC[v3 + 2] = ncZ;
    this.nrmO[v3] = noX; this.nrmO[v3 + 1] = noY; this.nrmO[v3 + 2] = noZ;
    this.col[v3] = r / 255.0; this.col[v3 + 1] = g / 255.0; this.col[v3 + 2] = b / 255.0;
    var v4 = v * 4;
    this.meta[v4] = matId; this.meta[v4 + 1] = grow; this.meta[v4 + 2] = bend; this.meta[v4 + 3] = opTarget;
    var v2 = v * 2;
    this.lean[v2] = leanX; this.lean[v2 + 1] = leanZ;
    this.anim[v4] = origX; this.anim[v4 + 1] = origY; this.anim[v4 + 2] = origZ; this.anim[v4 + 3] = phase;
    return v;
  };

  MeshBuilder.prototype.addQuad = function (a, b, c, d) {
    var i = this.iCount;
    this.idx[i] = a; this.idx[i + 1] = b; this.idx[i + 2] = c;
    this.idx[i + 3] = a; this.idx[i + 4] = c; this.idx[i + 5] = d;
    this.iCount += 6;
  };

  MeshBuilder.prototype.addGrid = function (baseOff, gC, gO, nC, nO, colArr, rows, cols, wrapCol, keepArr, growArr, matId, bendFn, opTarget, leanX, leanZ, animOrig, animPhase) {
    var startV = this.vCount;
    var ox = baseOff[0], oy = baseOff[1], oz = baseOff[2];
    var aox = animOrig ? animOrig[0] : KNOT[0];
    var aoy = animOrig ? animOrig[1] : KNOT[1];
    var aoz = animOrig ? animOrig[2] : KNOT[2];
    var phBase = animPhase || 0.0;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var k = r * cols + c;
        var k3 = k * 3;
        var cx = ox + gC[k3], cy = oy + gC[k3 + 1], cz = oz + gC[k3 + 2];
        var wx = gO ? ox + gO[k3] : cx;
        var wy = gO ? oy + gO[k3 + 1] : cy;
        var wz = gO ? oz + gO[k3 + 2] : cz;
        var nox = nO ? nO[k3] : nC[k3];
        var noy = nO ? nO[k3 + 1] : nC[k3 + 1];
        var noz = nO ? nO[k3 + 2] : nC[k3 + 2];
        var bend = bendFn ? bendFn(cy - KNOT[1]) : 0.0;
        this.addVert(
          cx, cy, cz, wx, wy, wz,
          nC[k3], nC[k3 + 1], nC[k3 + 2],
          nox, noy, noz,
          colArr[k3], colArr[k3 + 1], colArr[k3 + 2],
          matId, growArr[k], bend, opTarget, leanX, leanZ,
          aox, aoy, aoz, phBase
        );
      }
    }
    var maxC = wrapCol ? cols : cols - 1;
    for (var rr = 0; rr < rows - 1; rr++) {
      for (var cc = 0; cc < maxC; cc++) {
        var cn = wrapCol ? (cc + 1) % cols : cc + 1;
        var i00 = rr * cols + cc;
        var i01 = rr * cols + cn;
        var i10 = (rr + 1) * cols + cc;
        var i11 = (rr + 1) * cols + cn;
        if (keepArr && (!keepArr[i00] || !keepArr[i01] || !keepArr[i10] || !keepArr[i11])) continue;
        this.addQuad(startV + i00, startV + i01, startV + i11, startV + i10);
      }
    }
  };

  function buildBouquetMesh() {
    var rng = makeRng(SEED);
    var mb = new MeshBuilder(210000, 380000);
    var bendForY = function (offY) {
      var v = clamp(offY / 4.0, 0.0, 1.3);
      return v * v;
    };

    function newFlowerParams() {
      var ang = rng.uniform(0, TAU);
      return {
        open: 1.0 - BREATH * (0.5 - 0.5 * Math.cos(LEAN + ang * 0.3)),
        lx: SWAY * Math.sin(2 * LEAN + ang),
        lz: SWAY * Math.cos(LEAN + ang)
      };
    }

    function addTubeMesh(baseOff, path, radiusProfile, colorPerRow, nRings, nSlices, matId, pStart, pSpan, useBend, lx, lz, animOrig, animPhase) {
      var center = resample(path, nRings);
      var grid = new Float32Array(nRings * nSlices * 3);
      var colArr = new Float32Array(nRings * nSlices * 3);
      var growArr = new Float32Array(nRings * nSlices);
      for (var i = 0; i < nRings; i++) {
        var t = nRings > 1 ? i / (nRings - 1) : 0;
        var prev = center[Math.max(0, i - 1)];
        var next = center[Math.min(nRings - 1, i + 1)];
        var tan = norm3(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]);
        var s0 = cross3(tan, [0.31, 0.22, 0.92]);
        var side = norm3(s0[0], s0[1], s0[2]);
        var up = cross3(side, tan);
        var rad = interpProfile(radiusProfile, t);
        var cRow = typeof colorPerRow[0] === "number" ? colorPerRow : colorPerRow[i];
        var gr = clamp(pStart + t * pSpan, 0, 1);
        for (var j = 0; j < nSlices; j++) {
          var a = (j / nSlices) * TAU;
          var ca = Math.cos(a), sa = Math.sin(a);
          var idx = i * nSlices + j;
          var idx3 = idx * 3;
          grid[idx3] = center[i][0] + (side[0] * ca + up[0] * sa) * rad;
          grid[idx3 + 1] = center[i][1] + (side[1] * ca + up[1] * sa) * rad;
          grid[idx3 + 2] = center[i][2] + (side[2] * ca + up[2] * sa) * rad;
          colArr[idx3] = cRow[0]; colArr[idx3 + 1] = cRow[1]; colArr[idx3 + 2] = cRow[2];
          growArr[idx] = gr;
        }
      }
      var nrms = sheetNormals(grid, nRings, nSlices, true);
      mb.addGrid(baseOff, grid, null, nrms, null, colArr, nRings, nSlices, true, null, growArr, matId, useBend ? bendForY : null, 0.0, lx, lz, animOrig, animPhase);
      return center;
    }

    function addSphereMesh(cx, cy, cz, rx, ry, rz, rings, slices, col, matId, growVal, useBend, lx, lz, animPhase) {
      var grid = new Float32Array((rings + 1) * slices * 3);
      var nrms = new Float32Array((rings + 1) * slices * 3);
      var colArr = new Float32Array((rings + 1) * slices * 3);
      var growArr = new Float32Array((rings + 1) * slices);
      for (var ir = 0; ir <= rings; ir++) {
        var phi = (ir / rings) * Math.PI;
        var sp = Math.sin(phi), cp = Math.cos(phi);
        for (var ic = 0; ic < slices; ic++) {
          var th = (ic / slices) * TAU;
          var nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
          var k = ir * slices + ic, k3 = k * 3;
          grid[k3] = nx * rx; grid[k3 + 1] = ny * ry; grid[k3 + 2] = nz * rz;
          var nrm = norm3(nx / rx, ny / ry, nz / rz);
          nrms[k3] = nrm[0]; nrms[k3 + 1] = nrm[1]; nrms[k3 + 2] = nrm[2];
          colArr[k3] = col[0]; colArr[k3 + 1] = col[1]; colArr[k3 + 2] = col[2];
          growArr[k] = growVal;
        }
      }
      mb.addGrid([cx, cy, cz], grid, null, nrms, null, colArr, rings + 1, slices, true, null, growArr, matId, useBend ? bendForY : null, 0.0, lx, lz, [cx, cy, cz], animPhase || 0.0);
    }

    // -------------------------------------------------------------------------
    // 1. _paper(): smooth high-poly 2-layer origami cone + lower bell skirt
    // -------------------------------------------------------------------------
    var layerSpecs = [[5, 0.5], [7, 0.1]];
    for (var layer = 0; layer < 2; layer++) {
      var corners = layerSpecs[layer][0], turn = layerSpecs[layer][1];
      var nS = 68, nA = 140;
      var grid = new Float32Array(nS * nA * 3);
      var colArr = new Float32Array(nS * nA * 3);
      var keep = new Uint8Array(nS * nA);
      var grow = new Float32Array(nS * nA);
      for (var is = 0; is < nS; is++) {
        var s = is / (nS - 1);
        for (var ia = 0; ia < nA; ia++) {
          var a = -Math.PI + (ia / nA) * TAU;
          var side = Math.abs(a) / Math.PI;
          var mv = ((a / TAU) * corners + turn) % 1.0; if (mv < 0) mv += 1.0;
          var wedge = Math.abs(mv * 2 - 1);
          var limit = 0.35 + 0.50 * smoothstep(0.0, 0.55, side) + 0.10 * smoothstep(0.5, 1.0, side);
          var q = s * (limit + 0.12 * wedge * smoothstep(0.05, 0.3, side) - 0.05 * layer);
          var fold = Math.sin(a * 9 + 1.4 * layer) + 0.5 * Math.sin(a * 16 + 2.0);
          var lip = smoothstep(0.80, 1.0, s) * (1.0 - smoothstep(0.35, 0.75, side));
          var r = 0.30 + 2.35 * Math.pow(q, 0.80) + 0.10 * layer * smoothstep(0.1, 0.5, q) + 0.14 * lip;
          r += 0.055 * fold * smoothstep(0.0, 0.2, q) * (1 - 0.6 * q);
          var y = 5.0 * q - 0.16 * lip * lip;
          var idx = is * nA + ia, i3 = idx * 3;
          grid[i3] = r * Math.sin(a); grid[i3 + 1] = y; grid[i3 + 2] = r * Math.cos(a);
          var tone = 0.66 + 0.16 * fold * (1 - 0.6 * q) + 0.10 * s - 0.35 * Math.exp(-Math.pow(q / 0.07, 2));
          var c = mixColor(PAPER_DARK, PAPER_LIGHT, clamp(tone, 0, 1));
          c = mixColor(c, [255, 244, 216], 0.8 * smoothstep(0.975, 0.99, s));
          colArr[i3] = c[0]; colArr[i3 + 1] = c[1]; colArr[i3 + 2] = c[2];
          keep[idx] = (layer === 1 && side > 0.62 && s < 0.80) ? 0 : 1;
          grow[idx] = 0.28 + clamp(y / 5.2, 0, 1) * 0.72;
        }
      }
      var nrms = sheetNormals(grid, nS, nA, true);
      mb.addGrid(KNOT, grid, null, nrms, null, colArr, nS, nA, true, keep, grow, PAPER_M, null, 0, 0, 0, KNOT, layer * 0.14);
    }

    // Lower skirt
    var skNS = 32, skNA = 104;
    var skG = new Float32Array(skNS * skNA * 3);
    var skC = new Float32Array(skNS * skNA * 3);
    var skK = new Uint8Array(skNS * skNA);
    var skGr = new Float32Array(skNS * skNA);
    for (var sIs = 0; sIs < skNS; sIs++) {
      var sVal = sIs / (skNS - 1);
      for (var sIa = 0; sIa < skNA; sIa++) {
        var ang = (sIa / skNA) * TAU;
        var fVal = Math.sin(ang * 7) + 0.5 * Math.sin(ang * 12 + 1.0);
        var radS = (0.30 + 0.72 * Math.sin(Math.PI * 0.5 * Math.pow(sVal, 0.8))) * (1 + 0.10 * fVal * (1 - 0.4 * sVal));
        var kI = sIs * skNA + sIa, k3 = kI * 3;
        var yS = -1.75 * sVal + 0.05 * fVal * sVal;
        skG[k3] = radS * Math.sin(ang); skG[k3 + 1] = yS; skG[k3 + 2] = radS * Math.cos(ang);
        var cc = mixColor(PAPER_DARK, PAPER_LIGHT, clamp(0.55 + 0.26 * fVal + 0.15 * sVal, 0, 1));
        skC[k3] = cc[0]; skC[k3 + 1] = cc[1]; skC[k3 + 2] = cc[2];
        skK[kI] = Math.cos(ang) > -0.55 ? 1 : 0;
        skGr[kI] = clamp((yS + 1.85) / 1.85, 0, 1) * 0.30;
      }
    }
    var skN = sheetNormals(skG, skNS, skNA, true);
    mb.addGrid(KNOT, skG, null, skN, null, skC, skNS, skNA, true, skK, skGr, PAPER_M, null, 0, 0, 0, KNOT, 0.0);

    // -------------------------------------------------------------------------
    // 2. _ribbon(): smooth satin waist band, bow loops, tails, knot sphere
    // -------------------------------------------------------------------------
    var rbNH = 10, rbNA = 72;
    var rbG = new Float32Array(rbNH * rbNA * 3);
    var rbC = new Float32Array(rbNH * rbNA * 3);
    var rbGr = new Float32Array(rbNH * rbNA);
    for (var ih = 0; ih < rbNH; ih++) {
      var h = -1 + (2 * ih) / (rbNH - 1);
      var cb = mixColor(RIBBON_DARK, RIBBON_LIGHT, 0.6 + 0.3 * Math.cos(h * 7));
      for (var iba = 0; iba < rbNA; iba++) {
        var ab = (iba / rbNA) * TAU;
        var bi = ih * rbNA + iba, b3 = bi * 3;
        rbG[b3] = 0.40 * Math.sin(ab); rbG[b3 + 1] = 0.13 * h; rbG[b3 + 2] = 0.40 * Math.cos(ab);
        rbC[b3] = cb[0]; rbC[b3 + 1] = cb[1]; rbC[b3 + 2] = cb[2];
        rbGr[bi] = (Math.abs(Math.atan2(rbG[b3], rbG[b3 + 2])) / Math.PI) * 0.28;
      }
    }
    var rbN = sheetNormals(rbG, rbNH, rbNA, true);
    mb.addGrid(KNOT, rbG, null, rbN, null, rbC, rbNH, rbNA, true, null, rbGr, RIBBON_M, null, 0, 0, 0, KNOT, 0.0);

    var front = [KNOT[0], KNOT[1] + 0.02, KNOT[2] + 0.46];
    for (var sIdx = 0; sIdx < 2; sIdx++) {
      var sign = sIdx === 0 ? -1 : 1;
      var loopP = bezier([[0, 0, 0], [sign * 1.25, 0.95, 0.20], [sign * 1.75, -0.70, 0.34], [0, 0, 0.10]], 80);
      var tailP = bezier([[0, 0, 0.05], [sign * 0.35, -0.50, 0.42], [sign * 0.50, -1.15, 0.75], [sign * 1.05, -2.05, 0.80]], 60);
      var pieces = [[loopP, 0.14, 72, 0.32, 0.33, 1.0], [tailP, 0.15, 64, 0.62, 0.38, 2.0]];
      for (var pI = 0; pI < 2; pI++) {
        var cR = resample(pieces[pI][0], pieces[pI][2]);
        var wR = pieces[pI][1], nR = pieces[pI][2], nvR = 12;
        var gS = pieces[pI][3], gSp = pieces[pI][4], ribKind = pieces[pI][5];
        var rG = new Float32Array(nR * nvR * 3);
        var rC = new Float32Array(nR * nvR * 3);
        var rGr = new Float32Array(nR * nvR);
        for (var irR = 0; irR < nR; irR++) {
          var tR = irR / (nR - 1);
          var pPrev = cR[Math.max(0, irR - 1)], pNext = cR[Math.min(nR - 1, irR + 1)];
          var fl = cross3([pNext[0] - pPrev[0], pNext[1] - pPrev[1], pNext[2] - pPrev[2]], [0, 0, 1]);
          var flat = norm3(fl[0], fl[1], fl[2]);
          var across = norm3(0.8 * flat[0], 0.8 * flat[1], 0.8 * flat[2] + 0.5);
          var wCur = wR * (0.35 + 0.65 * smoothstep(0, 0.2, tR));
          for (var jv = 0; jv < nvR; jv++) {
            var v = -1 + (2 * jv) / (nvR - 1);
            var idR = irR * nvR + jv, i3R = idR * 3;
            rG[i3R] = cR[irR][0] + across[0] * wCur * v;
            rG[i3R + 1] = cR[irR][1] + across[1] * wCur * v;
            rG[i3R + 2] = cR[irR][2] + across[2] * wCur * v;
            var tn = clamp(0.55 + 0.35 * Math.sin(9 * tR + sign) + 0.25 * Math.pow(Math.abs(v), 4), 0, 1);
            var ccR = mixColor(RIBBON_DARK, RIBBON_LIGHT, tn);
            rC[i3R] = ccR[0]; rC[i3R + 1] = ccR[1]; rC[i3R + 2] = ccR[2];
            rGr[idR] = gS + tR * gSp;
          }
        }
        var rN = sheetNormals(rG, nR, nvR, false);
        mb.addGrid(front, rG, null, rN, null, rC, nR, nvR, false, null, rGr, RIBBON_M, null, 0, 0, 0, front, ribKind * 10.0 + (sign > 0 ? 1.0 : 0.0));
      }
    }
    addSphereMesh(front[0], front[1], front[2] + 0.08, 0.15, 0.14, 0.10, 14, 24, RIBBON_LIGHT, RIBBON_M, 0.30, false, 0, 0, 0.5);

    // -------------------------------------------------------------------------
    // 3. _tulip(): 12 high-poly smooth 6-petal tulips with morph + dewdrops + stamens
    // -------------------------------------------------------------------------
    var KNOTS = [0.0, 0.14, 0.42, 0.75, 1.0];
    var CLOSED = [0.04, 0.25, 0.35, 0.27, 0.08];
    var OPEN_DELTA = [0.0, 0.04, 0.08, 0.14, 0.27];
    var openTargets = [];

    for (var ti = 0; ti < TULIPS.length; ti++) {
      var tx = TULIPS[ti][0], tz = TULIPS[ti][1];
      var base = [tx, domeHeight(tx, tz), tz];
      var fp = newFlowerParams();
      openTargets.push(fp.open);
      var size = rng.uniform(0.88, 1.10);
      var deep = rng.uniform(0.0, 0.55);
      var loose = rng.uniform(0.35, 1.0);

      var tPhase = (ti / TULIPS.length) * 0.55;
      var ex = base[0] - KNOT[0], ey = base[1] - KNOT[1], ez = base[2] - KNOT[2];
      var stemPath = bezier([[0, 0, 0], [ex * 0.15, ey * 0.35, ez * 0.15], [ex * 0.75, ey * 0.68, ez * 0.75], [ex, ey, ez]], 40);
      var stemWorld = addTubeMesh(KNOT, stemPath, [0.055], STEM_COLOR, 32, 10, STEM_M, 0.0, 0.85, true, fp.lx, fp.lz, KNOT, tPhase * 0.5);
      var tip = stemWorld[stemWorld.length - 1];
      var back = stemWorld[stemWorld.length - 6];
      var sDir = norm3(tip[0] - back[0], tip[1] - back[1], tip[2] - back[2]);
      var axis = norm3(sDir[0] + rng.uniform(-0.20, 0.20), sDir[1] + rng.uniform(-0.20, 0.20), sDir[2] + rng.uniform(-0.20, 0.20) + 0.12);
      var frame = flowerFrame(axis, rng.uniform(0, TAU));
      var opened = [
        CLOSED[0] + loose * OPEN_DELTA[0], CLOSED[1] + loose * OPEN_DELTA[1],
        CLOSED[2] + loose * OPEN_DELTA[2], CLOSED[3] + loose * OPEN_DELTA[3],
        CLOSED[4] + loose * OPEN_DELTA[4]
      ];
      var tipWorld = [KNOT[0] + tip[0], KNOT[1] + tip[1], KNOT[2] + tip[2]];

      var nsT = 30, nuT = 22;
      var outlineArr = new Float32Array(nsT);
      var rCB = new Float32Array(nsT), rOB = new Float32Array(nsT);
      for (var isT = 0; isT < nsT; isT++) {
        var sT = isT / (nsT - 1);
        outlineArr[isT] = Math.pow(Math.sin(Math.PI * (0.15 + 0.62 * sT)), 0.65) * Math.pow(Math.max(0.0, 1 - Math.pow(sT, 6)), 0.55);
        rCB[isT] = evalLagrange5(KNOTS, CLOSED, sT) * TULIP_WIDTH;
        rOB[isT] = evalLagrange5(KNOTS, opened, sT) * TULIP_WIDTH;
      }

      for (var petal = 0; petal < 6; petal++) {
        var outer = petal % 2 === 0;
        var turnP = rng.uniform(-0.10, 0.10), tall = rng.uniform(0.93, 1.06);
        var lean = rng.uniform(-0.03, 0.05), wave = rng.uniform(0, TAU);
        var dews = [];
        if (outer) {
          for (var dw = 0; dw < DEW_PER_PETAL; dw++) {
            dews.push([rng.uniform(0.25, 0.85), rng.uniform(-0.7, 0.7), rng.uniform(0.026, 0.040)]);
          }
        }
        var gC = new Float32Array(nsT * nuT * 3);
        var gO = new Float32Array(nsT * nuT * 3);
        var pC = new Float32Array(nsT * nuT * 3);
        var pGr = new Float32Array(nsT * nuT);

        for (var isP = 0; isP < nsT; isP++) {
          var sP = isP / (nsT - 1);
          var sSin = Math.sin(Math.PI * sP), s5 = Math.pow(sP, 5), s6 = s5 * sP;
          var heartS = smoothstep(0.98, 0.40, sP);
          var flameS = 0.55 + 0.45 * smoothstep(1.0, 0.6, sP);
          var centerS = smoothstep(0.95, 0.5, sP) * smoothstep(0.1, 0.3, sP);
          var baseS = 0.85 * smoothstep(0.22, 0.02, sP);
          var innerS = smoothstep(0.98, 0.70, sP);
          var gBase = clamp((ti / TULIPS.length) * 0.45 + sP * 0.35, 0, 1);

          for (var iuP = 0; iuP < nuT; iuP++) {
            var u = -1 + (2 * iuP) / (nuT - 1);
            var absU = Math.abs(u), u2 = u * u;
            var angle = (TAU * petal) / 6 + turnP + (62 * Math.PI / 180) * outlineArr[isP] * u;
            var ca = Math.cos(angle), sa = Math.sin(angle);
            var baseMul = (outer ? 1.07 : 0.90) + 0.060 * u - 0.07 * u2;
            var tC = 0.020 * Math.exp(-Math.pow(u / 0.10, 2)) * sSin;
            var tR = 0.010 * Math.cos(u * 11) * sSin;
            var tW = 0.012 * Math.sin(5 * u + wave) * absU;

            var rC = rCB[isP] * baseMul + tC + tR + tW * s5;
            var hC = TULIP_HEIGHT * tall * sP * (outer ? 1.0 : 1.04);
            var wC = mulMat(rC * ca * size, hC * size, rC * sa * size, frame);

            var rO = rOB[isP] * baseMul + lean * loose * sP * sP + tC + tR + (tW + 0.05 * loose * (1 - u2)) * s5;
            var hO = TULIP_HEIGHT * tall * sP * (outer ? 1.0 : 1.04) - 0.035 * loose * s6;
            var wO = mulMat(rO * ca * size, hO * size, rO * sa * size, frame);

            var idP = isP * nuT + iuP, i3P = idP * 3;
            gC[i3P] = wC[0]; gC[i3P + 1] = wC[1]; gC[i3P + 2] = wC[2];
            gO[i3P] = wO[0]; gO[i3P + 1] = wO[1]; gO[i3P + 2] = wO[2];

            var border = 0.70 + 0.07 * Math.sin(17 * sP + wave) +
              0.05 * Math.sin(31 * sP + 2 * wave * (u < 0 ? -1 : u > 0 ? 1 : 0)) -
              0.30 * smoothstep(0.55, 1.0, sP);
            var flame = smoothstep(border + 0.20, border - 0.22, absU);
            var c = mixColor(PETAL_PALE, PETAL_PINK, flame * flameS);
            var heart = Math.exp(-Math.pow(u / (0.48 - 0.22 * sP), 2)) * heartS;
            c = mixColor(c, PETAL_DEEP, clamp(0.72 * heart + deep * 0.45 * flame, 0, 1));
            var vein = Math.pow(0.5 + 0.5 * Math.cos(u * 14 * (1 - 0.2 * sP) + 0.5 * Math.sin(5 * sP + wave)), 3);
            c = mixColor(c, PETAL_DEEP, 0.30 * vein * flame);
            c = mixColor(c, PETAL_PALE, 0.35 * Math.exp(-Math.pow(u / 0.07, 2)) * centerS);
            c = mixColor(c, PETAL_BASE, baseS);
            if (!outer) {
              var mulIn = 0.92 - 0.34 * smoothstep(0.35, 0.95, absU) * innerS;
              c = [c[0] * mulIn, c[1] * mulIn, c[2] * mulIn];
            }
            for (var dI = 0; dI < dews.length; dI++) {
              var ds = (sP - dews[dI][0]) * TULIP_HEIGHT;
              var du = (u - dews[dI][1]) * 0.42;
              var drp = dews[dI][2];
              var shMul = 1.0 - 0.30 * Math.exp(-((ds + 0.9 * drp) * (ds + 0.9 * drp) + du * du) / (drp * drp));
              c = [c[0] * shMul, c[1] * shMul, c[2] * shMul];
              c = mixColor(c, [255, 255, 255], 0.92 * Math.exp(-(ds * ds + du * du) / Math.pow(0.75 * drp, 2)));
            }
            pC[i3P] = c[0]; pC[i3P + 1] = c[1]; pC[i3P + 2] = c[2];
            pGr[idP] = gBase;
          }
        }
        var nC = sheetNormals(gC, nsT, nuT, false);
        var nO = sheetNormals(gO, nsT, nuT, false);
        mb.addGrid(tipWorld, gC, gO, nC, nO, pC, nsT, nuT, false, null, pGr, TULIP_M, bendForY, fp.open, fp.lx, fp.lz, tipWorld, tPhase);
      }

      // 7 smooth stamen / pistil tubes
      for (var j = 0; j < 7; j++) {
        var isPst = j === 6;
        var outV = isPst ? [0, 0, 0] : [Math.cos((TAU * j) / 6) * 0.13, 0, Math.sin((TAU * j) / 6) * 0.13];
        var tH = isPst ? 0.46 : 0.50;
        var lPts = [
          mulMat(outV[0] * 0.4 * size, 0, outV[2] * 0.4 * size, frame),
          mulMat(outV[0] * size, tH * 0.5 * size, outV[2] * size, frame),
          mulMat(outV[0] * 1.15 * size, tH * size, outV[2] * 1.15 * size, frame)
        ];
        var stCol = new Array(10);
        for (var sc = 0; sc < 10; sc++) {
          stCol[sc] = isPst ? PISTIL_COLOR : (sc / 9 > 0.45 ? ANTHER_COLOR : PISTIL_COLOR);
        }
        addTubeMesh(tipWorld, lPts, isPst ? [0.05, 0.05, 0.07] : [0.014, 0.018, 0.036], stCol, 10, 6, STEM_M, 0.72, 0.28, true, fp.lx, fp.lz, tipWorld, tPhase);
      }
    }

    // -------------------------------------------------------------------------
    // 4. _leaf(): 14 prominent, broad, V-trough botanical tulip sword leaves
    // -------------------------------------------------------------------------
    var leafLayout = [
      // 5 front-V & lower-front leaves clearly visible inside the kraft opening & between lower tulips
      { az: 0.04,  reach: 0.96, zMul: 0.92, lift: 0.22, w: 0.48, lean: 0.05 },
      { az: 0.44,  reach: 1.06, zMul: 0.88, lift: 0.34, w: 0.52, lean: 0.12 },
      { az: -0.42, reach: 1.04, zMul: 0.88, lift: 0.30, w: 0.50, lean: -0.10 },
      { az: 0.80,  reach: 1.24, zMul: 0.78, lift: 0.44, w: 0.56, lean: 0.18 },
      { az: -0.78, reach: 1.22, zMul: 0.78, lift: 0.42, w: 0.54, lean: -0.16 },

      // 5 tall left/right framing tulip blades curving proudly around edges & peeking above kraft wings
      { az: 1.18,  reach: 1.56, zMul: 0.65, lift: 0.86, w: 0.58, lean: 0.22 },
      { az: -1.16, reach: 1.58, zMul: 0.65, lift: 0.92, w: 0.60, lean: -0.22 },
      { az: 1.54,  reach: 1.62, zMul: 0.58, lift: 0.78, w: 0.54, lean: 0.15 },
      { az: -1.52, reach: 1.60, zMul: 0.58, lift: 0.74, w: 0.52, lean: -0.15 },
      { az: 1.98,  reach: 1.48, zMul: 0.68, lift: 0.98, w: 0.50, lean: 0.10 },

      // 4 upper crown pointed tulip tips peeking cleanly between the top blooms
      { az: 2.55,  reach: 1.28, zMul: 0.76, lift: 1.12, w: 0.48, lean: 0.08 },
      { az: -2.52, reach: 1.32, zMul: 0.76, lift: 1.16, w: 0.50, lean: -0.08 },
      { az: 3.05,  reach: 1.18, zMul: 0.82, lift: 1.22, w: 0.46, lean: 0.04 },
      { az: -2.05, reach: 1.46, zMul: 0.70, lift: 1.02, w: 0.48, lean: -0.10 }
    ];

    for (var lk = 0; lk < leafLayout.length; lk++) {
      var spec = leafLayout[lk];
      var lx = spec.reach * Math.sin(spec.az);
      var lz = spec.reach * Math.cos(spec.az) * spec.zMul;
      var endL = [lx - KNOT[0], domeHeight(lx * 0.85, lz * 0.85) + spec.lift - KNOT[1], lz - KNOT[2]];
      var fpl = newFlowerParams();
      var nLP = 48, nvL = 16;
      var pathL = resample(bezier([
        [0, 0, 0],
        [endL[0] * 0.24, endL[1] * 0.30, endL[2] * 0.24],
        [endL[0] * 0.68, endL[1] * 0.74, endL[2] * 0.68],
        endL
      ], 64), nLP);
      var outL = norm3(lx + 1e-6, 0, lz + 1e-6);
      var sRaw = cross3([0, 1, 0], outL);
      var sideL = norm3(sRaw[0] + spec.lean * outL[0], sRaw[1] + spec.lean * outL[1], sRaw[2] + spec.lean * outL[2]);
      var wMax = spec.w;

      var lG = new Float32Array(nLP * nvL * 3);
      var lC = new Float32Array(nLP * nvL * 3);
      var lGr = new Float32Array(nLP * nvL);
      for (var il = 0; il < nLP; il++) {
        var tL = il / (nLP - 1);
        // Classic broad fleshy tulip strap/lanceolate blade tapering to a crisp spear tip
        var wL = wMax * Math.pow(Math.sin(Math.PI * Math.pow(clamp(tL, 0, 1), 0.70)), 0.82) * (1.0 - 0.16 * tL);
        var cupS = Math.sin(Math.PI * tL);
        var waveEdge = Math.sin(tL * 7.2 + lk * 1.4);
        for (var jvL = 0; jvL < nvL; jvL++) {
          var vL = -1 + (2 * jvL) / (nvL - 1);
          var v2 = vL * vL;
          var idL = il * nvL + jvL, i3L = idL * 3;
          // Deep longitudinal V-trough fold + subtle wavy leaf margin
          var curlOut = -0.22 * v2 * cupS + 0.042 * waveEdge * v2;
          lG[i3L] = pathL[il][0] + sideL[0] * wL * vL + outL[0] * curlOut;
          lG[i3L + 1] = pathL[il][1] + sideL[1] * wL * vL + outL[1] * curlOut;
          lG[i3L + 2] = pathL[il][2] + sideL[2] * wL * vL + outL[2] * curlOut;
          // Waxy glaucous tulip-green with crisp deep fold shadow & bright blade edges
          var keel = Math.exp(-Math.pow(vL / 0.12, 2));
          var pVeins = Math.pow(0.5 + 0.5 * Math.cos(vL * 18), 2) * 0.11;
          var edgeHi = Math.pow(Math.abs(vL), 2.0) * 0.22 * Math.pow(tL, 0.7);
          var tnL = clamp(0.16 + 0.56 * Math.pow(tL, 0.82) - 0.34 * keel + pVeins + edgeHi, 0, 1);
          var cL = mixColor(LEAF_DARK, LEAF_LIGHT, tnL);
          lC[i3L] = cL[0]; lC[i3L + 1] = cL[1]; lC[i3L + 2] = cL[2];
          lGr[idL] = tL;
        }
      }
      var lN = sheetNormals(lG, nLP, nvL, false);
      mb.addGrid(KNOT, lG, null, lN, null, lC, nLP, nvL, false, null, lGr, LEAF_M, bendForY, 0, fpl.lx, fpl.lz, KNOT, (lk / leafLayout.length) * 0.36);
    }

    // -------------------------------------------------------------------------
    // 5. _spray(): 40 airy branching baby's breath sprays + 440 pearl blossoms
    // -------------------------------------------------------------------------
    for (var sk = 0; sk < SPRAY_COUNT; sk++) {
      var azS = TAU * sk * 0.618;
      var reachS = 1.85 * Math.sqrt((sk + 0.5) / SPRAY_COUNT);
      var sx = reachS * Math.sin(azS);
      var sz = reachS * Math.cos(azS) * (Math.cos(azS) > 0 ? 0.55 : 0.85);
      if (sz > 0) sx *= 0.82;
      var lift = sz < -0.3 ? 0.72 + 0.38 * rng.random() : 0.32 * rng.random() + 0.42;
      var endS = [sx, domeHeight(sx, sz) + lift, sz];
      var fps = newFlowerParams();
      var spEx = endS[0] - KNOT[0], spEy = endS[1] - KNOT[1], spEz = endS[2] - KNOT[2];
      var spPath = bezier([[0, 0, 0], [spEx * 0.15, spEy * 0.35, spEz * 0.15], [spEx * 0.75, spEy * 0.68, spEz * 0.75], [spEx, spEy, spEz]], 40);
      var spPhase = (sk / SPRAY_COUNT) * 0.58;
      var pPath = addTubeMesh(KNOT, spPath, [0.015], TWIG_COLOR, 16, 5, STEM_M, 0.15, 0.78, true, fps.lx, fps.lz, KNOT, spPhase * 0.45);
      var blCol = BLOSSOM_COLORS[rng.integers(BLOSSOM_COLORS.length)];
      var pBase = (sk / SPRAY_COUNT) * 0.55;

      for (var jb = 0; jb < BLOSSOMS_PER_SPRAY; jb++) {
        var root = pPath[Math.floor(pPath.length * rng.uniform(0.78, 0.98))];
        var dir = norm3(rng.normal(), rng.normal() + 0.85, rng.normal());
        var lenB = rng.uniform(0.18, 0.44);
        var tipB = [KNOT[0] + root[0] + dir[0] * lenB, KNOT[1] + root[1] + dir[1] * lenB, KNOT[2] + root[2] + dir[2] * lenB];
        var twigPts = [
          [KNOT[0] + root[0], KNOT[1] + root[1], KNOT[2] + root[2]],
          [(KNOT[0] + root[0] + tipB[0]) * 0.5, (KNOT[1] + root[1] + tipB[1]) * 0.5, (KNOT[2] + root[2] + tipB[2]) * 0.5],
          tipB
        ];
        addTubeMesh([0, 0, 0], twigPts, [0.012], [TWIG_COLOR[0] * 0.92, TWIG_COLOR[1] * 0.92, TWIG_COLOR[2] * 0.92], 4, 4, STEM_M, 0.65, 0.25, true, fps.lx, fps.lz, KNOT, spPhase * 0.5);
        var blRad = rng.uniform(0.040, 0.062);
        var blMul = rng.uniform(0.86, 1.06);
        addSphereMesh(tipB[0], tipB[1], tipB[2], blRad, blRad, blRad, 5, 8, [blCol[0] * blMul, blCol[1] * blMul, blCol[2] * blMul], BLOSSOM_M, pBase + rng.random() * 0.45, true, fps.lx, fps.lz, spPhase + jb * 0.015);
      }
    }

    var meanOpen = 0;
    for (var ot = 0; ot < openTargets.length; ot++) meanOpen += openTargets[ot];
    meanOpen /= openTargets.length;

    return {
      posC: mb.posC.subarray(0, mb.vCount * 3),
      posO: mb.posO.subarray(0, mb.vCount * 3),
      nrmC: mb.nrmC.subarray(0, mb.vCount * 3),
      nrmO: mb.nrmO.subarray(0, mb.vCount * 3),
      col: mb.col.subarray(0, mb.vCount * 3),
      meta: mb.meta.subarray(0, mb.vCount * 4),
      lean: mb.lean.subarray(0, mb.vCount * 2),
      anim: mb.anim.subarray(0, mb.vCount * 4),
      idx: mb.idx.subarray(0, mb.iCount),
      vertCount: mb.vCount,
      triCount: mb.iCount / 3,
      meanOpen: meanOpen
    };
  }

  // Smooth high-poly loose falling petal template + 30 per-instance configs
  function buildPetalsMesh() {
    var ROWS = 13, COLS = 10;
    var rng = makeRng(SEED + 3);
    var grid = new Float32Array(ROWS * COLS * 3);
    var col = new Float32Array(ROWS * COLS * 3);
    for (var ir = 0; ir < ROWS; ir++) {
      var s = ir / (ROWS - 1);
      var width = 0.40 * Math.pow(Math.sin(Math.PI * (0.10 + 0.82 * s)), 0.7);
      for (var ic = 0; ic < COLS; ic++) {
        var u = -1 + (2 * ic) / (COLS - 1);
        var idx = ir * COLS + ic, i3 = idx * 3;
        grid[i3] = width * u;
        grid[i3 + 1] = 0.16 * u * u + 0.22 * (s - 0.5) * (s - 0.5);
        grid[i3 + 2] = s - 0.5;
        var tn = mixColor(PETAL_BASE, PETAL_PINK, smoothstep(0.0, 0.35, s));
        tn = mixColor(tn, PETAL_PALE, 0.7 * u * u);
        col[i3] = tn[0] / 255.0; col[i3 + 1] = tn[1] / 255.0; col[i3 + 2] = tn[2] / 255.0;
      }
    }
    var nrm = sheetNormals(grid, ROWS, COLS, false);
    var inds = [];
    for (var r = 0; r < ROWS - 1; r++) {
      for (var c = 0; c < COLS - 1; c++) {
        var a = r * COLS + c, b = a + 1, cc = a + COLS, d = cc + 1;
        inds.push(a, b, d, a, d, cc);
      }
    }
    var items = [];
    for (var n = 0; n < PETAL_COUNT; n++) {
      var side = n % 2 === 0 ? 1.0 : -1.0;
      var u0 = (n * 0.6180339887) % 1.0;
      items.push({
        size: rng.uniform(PETAL_SIZE_MIN, PETAL_SIZE_MAX),
        axis: norm3(rng.normal(), rng.normal(), rng.normal()),
        angle: rng.uniform(0, TAU),
        spinRate: rng.uniform(0.55, 1.45) * (n % 2 === 0 ? 1 : -1),
        // Intro whirlpool parameters (used ONLY during 0.0 -> 4.9s bloom)
        vortexY0: u0,
        vortexFallSpeed: rng.uniform(0.035, 0.072),
        vortexRScale: rng.uniform(0.76, 1.24),
        vortexAng0: (n / PETAL_COUNT) * TAU * 3.0 + rng.uniform(-0.35, 0.35),
        vortexDir: 1.0,
        flutterPhase: rng.uniform(0, TAU),
        // Calm post-intro falling-petal drift parameters (matches previous peaceful drift)
        level: u0,
        speed: rng.uniform(0.028, 0.052),
        home: side * Math.pow(rng.uniform(0.22, 1.0), 0.6) * VIEW_WIDTH * 0.54,
        depth: (n % 4 === 0 ? 2.7 : -3.2),
        shade: rng.uniform(0.84, 1.08)
      });
    }
    return {
      pos: grid,
      nrm: nrm,
      col: col,
      idx: new Uint16Array(inds),
      items: items
    };
  }

  window.LolaBouquet = {
    buildBouquetMesh: buildBouquetMesh,
    buildPetalsMesh: buildPetalsMesh,
    constants: {
      TULIP_COUNT: TULIPS.length,
      TURN_ANGLE: -22.77,
      CAMERA_TILT: 20.0,
      CAMERA_DISTANCE: 17.0,
      VIEW_WIDTH: VIEW_WIDTH,
      CENTER_HEIGHT: -0.55,
      SUN_SHADOW: 0.30,
      SUN_SHIFT: -0.891,
      DUST_COUNT: 110,
      RAY_LIGHT: 0.30,
      CELL_FILL: 0.56,
      BRIGHTNESS: 1.55,
      OUTLINE: 0.52,
      OCCLUSION: 0.62,
      TRANSLUCENCY: 0.42,
      SUN_COLOR: [255 / 255, 232 / 255, 198 / 255],
      SHADE_COLOR: [228 / 255, 184 / 255, 170 / 255],
      DUST_COLOR: [255, 206, 130],
      RAY_COLOR: [255 / 255, 176 / 255, 104 / 255],
      BACKGROUND: [5 / 255, 5 / 255, 5 / 255]
    }
  };
})();
