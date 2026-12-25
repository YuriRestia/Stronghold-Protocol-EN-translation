// render/vfx/gl.js — the WebGL2 side of the official battle effects: programs per (geometry kind × shader family
// variant), the instanced quad / mesh draws and the CPU-built triangle draws of render/vfx/geom.js, textures and
// meshes on the GPU, the material render states, and the board's depth heightfield for the ZTest materials.
// It draws into the Pixi canvas's own context (render/vfx/system.js calls it from inside the Pixi render and resets
// Pixi's GL state afterwards).
// (fork) Programs build in parallel where the GL offers KHR_parallel_shader_compile: a draw whose program is still
// building is skipped like one whose texture still loads, so no frame waits on a shader compile.
//
// Blending onto the effect canvas: the Pixi canvas is transparent over the three.js board and composited with
// premultiplied alpha (displayed = C + board × (1 − A)). A material's colour factors are used as they are; its alpha
// factors (meant for an opaque target) are replaced so that the board shows through as the client draws it:
// OneMinusSrcAlpha destinations accumulate coverage (One, OneMinusSrcAlpha), additive / screen-like destinations keep
// the target alpha (Zero, One), and the Multiply family darkens by the luminance it multiplies with.
// (fork) A dynamic illustration's target (option `rtAlpha`) is different: the official illustration camera clears its
// render texture to alpha 1 and the card adds RT.rgb + background × RT.a, so the RT alpha is a transmittance and the
// materials' own alpha factors are meant for it [src: official GameAssembly.dll DynIllustMgr._InitDisplay
// set_backgroundColor (0,0,0,1); [uc]shaders.ab UI/UI_RT_DYN_ILLUST blend One SrcAlpha]. With rtAlpha the factors are
// translated to our coverage (1 − transmittance): (Zero, OneMinusSrcAlpha) → (One, OneMinusSrcAlpha) as before,
// (One, OneMinusSrcAlpha) → (Zero, OneMinusSrcAlpha) (Mask/Erase: the pixel becomes see-through), (Zero, One) kept.
// Culling: Unity treats clockwise screen triangles as front faces; the effects reach the screen with the same winding
// (the battle frame's flip is part of the camera equivalence), so frontFace(CW) + the material's cull mode.

import { vertexSource, fragmentSource, DEPTH_VS, DEPTH_FS, LOC, INST_ROW } from './glsl.js';
import { QUAD_STRIDE, MESH_STRIDE, STRIP_STRIDE } from './geom.js';
import { unpackRaw } from '../spineskin.js';
import { ParticleExpander } from './gpuparticles.js';
import { BLEND, UNIFORM_DEFAULTS } from './materials.js';

// (fork) instance textures per kind, used in turn one a frame: a GPU up to INST_RING − 1 frames behind never makes the
// frame's upload wait
const INST_RING = 4;
const DEFAULT_TEX = { white: [255, 255, 255, 255], black: [0, 0, 0, 255], gray: [128, 128, 128, 255], grey: [128, 128, 128, 255], bump: [128, 128, 255, 255], clear: [0, 0, 0, 0] };

export class FxGL {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {{ texture: (key: string) => { image: any, info: any } | null, mesh: (key: string) => any }} lib
   * @param {{ rtAlpha?: boolean }} [opts] rtAlpha: the target is a dynamic illustration's (see the header)
   */
  constructor(gl, lib, opts = {}) {
    this.gl = gl;
    this.lib = lib;
    this.rtAlpha = !!opts.rtAlpha;
    this.programs = new Map();     // `${kind}|${mat.key}` → program record
    this.textures = new Map();     // `${key}|${half}` → { tex, bytes }
    this.meshes = new Map();       // mesh key → { vao, vbo, ibo, sub: [{ first, count }], type }
    this.defaults = {};
    this.stats = { draws: 0, programs: 0, textures: 0, texBytes: 0, quads: 0, meshes: 0, tris: 0 };
    this.hasDepth = !!(gl.getContextAttributes && gl.getContextAttributes()?.depth);
    // (fork) KHR_parallel_shader_compile: programs build off the main thread (see program())
    this.parallel = gl.getExtension?.('KHR_parallel_shader_compile') || null;
    // (fork, 2026-12-12) The frame's particle records go up as float textures (instQuad / instMesh) that the vertex
    // shader reads by instance (glsl.js INST_FETCH): a draw sets one uniform, its first record, instead of eight or nine
    // vertexAttribPointer calls and a buffer bind (a Grand Alliance relay field: about 550 draws a frame,
    // crew-docs/combat-render-gpu/report.md). The texture unit is the last one, out of the materials' way.
    this.instUnit = Math.min(15, (gl.getParameter?.(gl.MAX_TEXTURE_IMAGE_UNITS) || 16) - 1);
    // (fork, 2026-12-13) each a ring of INST_RING textures, the next one each frame (_instUpload): a frame's records never
    // go into a texture the GPU may still read for an earlier frame, which made the upload wait for the GPU
    this.instQuad = { tex: null, ring: [], k: -1 };
    this.instMesh = { tex: null, ring: [], k: -1 };
    // (fork, 2026-12-13) the battle's particles expanded on the GPU (gpuparticles.js); not an illustration's FxGL
    this.expander = this.rtAlpha ? null : new ParticleExpander(gl);
    this._init();
  }

  _init() {
    const gl = this.gl;
    // the shared quad corners
    this.cornerVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]), gl.STATIC_DRAW);
    this.cornerIbo = gl.createBuffer();
    // dynamic buffers
    this.stripVbo = gl.createBuffer();
    this.stripIbo = gl.createBuffer();
    // quad VAO
    this.quadVao = gl.createVertexArray();
    gl.bindVertexArray(this.quadVao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cornerIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerVbo);
    gl.enableVertexAttribArray(LOC.corner);
    gl.vertexAttribPointer(LOC.corner, 2, gl.FLOAT, false, 8, 0);
    // strip VAO
    this.stripVao = gl.createVertexArray();
    gl.bindVertexArray(this.stripVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stripVbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.stripIbo);
    const S = STRIP_STRIDE * 4;
    gl.enableVertexAttribArray(LOC.pos); gl.vertexAttribPointer(LOC.pos, 3, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(LOC.uv); gl.vertexAttribPointer(LOC.uv, 2, gl.FLOAT, false, S, 12);
    gl.enableVertexAttribArray(LOC.vcol); gl.vertexAttribPointer(LOC.vcol, 4, gl.FLOAT, false, S, 20);
    gl.enableVertexAttribArray(LOC.nrm); gl.vertexAttribPointer(LOC.nrm, 3, gl.FLOAT, false, S, 36);
    gl.bindVertexArray(null);
    // 1×1 default textures
    for (const [name, c] of Object.entries(DEFAULT_TEX)) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(c));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.defaults[name] = t;
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    // depth heightfield program. (fork, 2026-12-13) With KHR_parallel_shader_compile it builds in the background like the
    // effects' own programs (_depthReady takes it once the driver is done): this object is made on the first frame that
    // draws an official effect — a battle's start — where a blocking link stalled it ~125 ms (4K, D3D11)
    this.depthProg = null; this.depthVp = null; this._depthBuild = null;
    if (this.parallel) this._depthBuild = this._startLink(DEPTH_VS, DEPTH_FS);
    else this._setDepthProg(this._link(DEPTH_VS, DEPTH_FS));
    this.hfVao = null; this.hfVbo = null; this.hfCount = 0;
    this.sceneVao = null; this.sceneVbo = null; this.sceneIbo = null; this.sceneIdxCount = 0; this.sceneIdxType = 0;
  }

  _link(vs, fs) {
    return this._linked(this._startLink(vs, fs));
  }

  _setDepthProg(p) {
    this.depthProg = p || null;
    this.depthVp = p ? this.gl.getUniformLocation(p, 'u_vp') : null;
  }

  /** (fork) The depth heightfield program, once its background build is done (never waits); null meanwhile. */
  _depthReady() {
    const b = this._depthBuild;
    if (b && this.gl.getProgramParameter(b.prog, this.parallel.COMPLETION_STATUS_KHR)) {
      this._depthBuild = null;
      try { this._setDepthProg(this._linked(b)); } catch (err) { console.warn('[fx] depth program failed', err?.message || err); }
    }
    return this.depthProg;
  }

  /**
   * (fork) Compile and link without asking how it went: no status query, so nothing waits for the driver's compile
   * (with ANGLE on D3D11 one fx program takes 10–60 ms). _linked asks afterwards.
   */
  _startLink(vs, fs) {
    const gl = this.gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
    const p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, f);
    gl.linkProgram(p);
    return { prog: p, v, f };
  }

  /**
   * (fork) The program of a started link once it checks out (blocks until the compile is done), else an error. One
   * status query — the link's; a failed link then names the shader that did not compile. (fork, 2026-12-13) Every query
   * is a synchronous round trip to the GPU process, which waits behind its queue: at a battle's start a compile status
   * asked after COMPLETION_STATUS_KHR said done still took 28–136 ms (docs/history/0.3.4.md §37.124).
   */
  _linked({ prog: p, v, f }) {
    const gl = this.gl;
    try {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        for (const s of [v, f]) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); gl.deleteProgram(p); throw new Error(`fx shader: ${log}`); }
        const log = gl.getProgramInfoLog(p); gl.deleteProgram(p); throw new Error(`fx program: ${log}`);
      }
    } finally {
      gl.deleteShader(v); gl.deleteShader(f);
    }
    return p;
  }

  /**
   * The program of a geometry kind and compiled material (built on first use). (fork) With KHR_parallel_shader_compile
   * the first call only starts the build and returns null, like a texture still loading (the draw skips the item);
   * later calls return the program once the driver reports it done (COMPLETION_STATUS_KHR, which never waits), so no
   * frame stalls on a compile. Without the extension the build blocks as before.
   */
  program(kind, mat) {
    const key = `${kind}|${mat.key}`;
    let rec = this.programs.get(key);
    if (rec !== undefined) return rec && rec.building ? this._settle(key, kind, rec, mat) : rec;
    if (this.parallel) {
      try {
        const b = this._startLink(vertexSource(kind, mat.defs), fragmentSource(mat.family, mat.defs));
        this.programs.set(key, { building: b });
        return null;
      } catch (err) {
        console.warn('[fx] program failed', mat.family, err?.message || err);
        this.programs.set(key, null);
        return null;
      }
    }
    return this._build(key, kind, null, mat);
  }

  /** (fork) A program whose build is under way: its record once the driver is done, else null (asked again later). */
  _settle(key, kind, rec, mat) {
    if (!this.gl.getProgramParameter(rec.building.prog, this.parallel.COMPLETION_STATUS_KHR)) return null;
    return this._build(key, kind, rec.building, mat);
  }

  /** (fork) Is this program's build still under way (KHR_parallel_shader_compile)? */
  building(kind, mat) {
    const rec = this.programs.get(`${kind}|${mat.key}`);
    return !!(rec && rec.building);
  }

  /** The program record of a key: from a finished build (`started`), else built here (blocking). */
  _build(key, kind, started, mat) {
    const gl = this.gl;
    let rec;
    try {
      const prog = started ? this._linked(started) : this._link(vertexSource(kind, mat.defs), fragmentSource(mat.family, mat.defs));
      const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
      const uniforms = [];
      let unit = 0;
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(prog, i);
        if (!info) continue;
        // (fork) the instance records' sampler and base are the draw's own (instUnit), no material texture
        if (info.name === 'u_inst' || info.name === 'u_instBase') continue;
        const loc = gl.getUniformLocation(prog, info.name);
        const name = info.name.startsWith('u') ? info.name.slice(1) : info.name;
        const u = { name, loc, type: info.type, unit: -1, cube: info.type === gl.SAMPLER_CUBE };
        if (info.type === gl.SAMPLER_2D || u.cube) u.unit = unit++;
        uniforms.push(u);
      }
      rec = { prog, uniforms, inst: gl.getUniformLocation(prog, 'u_inst'), instBase: gl.getUniformLocation(prog, 'u_instBase'), instSet: false, vp: gl.getUniformLocation(prog, 'u_vp'), time: gl.getUniformLocation(prog, 'u_Time'), camPos: gl.getUniformLocation(prog, 'u_WorldSpaceCameraPos'), pass: -1, plans: new WeakMap() };
      // (fork) the dynamic illustrations' families (glsl-l2d.js): frame-level uniforms set by draw(); the frame copy's
      // sampler takes the unit after the material's
      const at = (nm) => gl.getUniformLocation(prog, nm);
      const grab = uniforms.find((x) => x.name === '_GrabTexture');
      if (grab) rec.grab = grab;
      for (const [k, nm] of [['grabParams', 'u_GrabParams'], ['grabSize', 'u_GrabSize'], ['screen', 'u_ScreenParams'], ['viewRot', 'u_ViewRot'], ['invViewRot', 'u_InvViewRot'], ['psPos', 'u_ParticleSystemPositionWS']]) {
        const l = at(nm);
        if (l) rec[k] = l;
      }
      this.stats.programs++;
    } catch (err) {
      console.warn('[fx] program failed', mat.family, err?.message || err);
      rec = null;
    }
    this.programs.set(key, rec);
    return rec;
  }

  /**
   * The uniform binding plan of a material on a program (built once): its textures by sampler unit, its floats and
   * vectors with their values resolved (material value, else the family default).
   */
  _plan(rec, mat) {
    let p = rec.plans.get(mat);
    if (p) return p;
    const gl = this.gl;
    p = { tex: [], f: [], v: [] };
    for (const u of rec.uniforms) {
      const nm = u.name;
      if (nm === '_vp' || nm === '_Time' || nm === '_WorldSpaceCameraPos' || FRAME_UNIFORMS.has(nm)) continue;
      if (u.unit >= 0) {
        const t = mat.textures.find((x) => x.name === nm);
        const fallback = u.cube ? this._defaultCube() : this.defaults[t?.def || 'white'] || this.defaults.white;
        p.tex.push({ loc: u.loc, unit: u.unit, key: t && t.key ? t.key : null, cube: u.cube, fallback, glTex: null });
      } else if (u.type === gl.FLOAT) p.f.push({ loc: u.loc, name: nm, value: mat.floats[nm] ?? UNIFORM_DEFAULTS[nm] ?? 0 });
      else if (u.type === gl.FLOAT_VEC4) p.v.push({ loc: u.loc, name: nm, value: mat.vecs[nm] || (nm.endsWith('_ST') ? ST1 : nm.startsWith('_Rotation') ? ROT1 : V0) });
    }
    rec.plans.set(mat, p);
    return p;
  }

  /** (fork) A 1×1 black cubemap: a samplerCube whose material names no loaded cubemap. */
  _defaultCube() {
    if (this.defaults.cube) return this.defaults.cube;
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    for (let f = 0; f < 6; f++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    this.defaults.cube = t;
    return t;
  }

  /**
   * (fork) A cubemap texture key: its image holds the six faces side by side, +X −X +Y −Y +Z −Z, each image-row-first
   * as Unity stores a cubemap face (`info.cube`; null while the image loads).
   */
  _cubeTexture(key, half) {
    const id = `${key}|${half ? 1 : 0}|cube`;
    const t = this.textures.get(id);
    if (t) return t.tex;
    const src = this.lib.texture(key, half);
    if (!src || !src.image) return null;
    const gl = this.gl, img = src.image;
    const size = img.height | 0;
    // a page canvas, or an OffscreenCanvas in a Worker (the animated illustrations' render/dynillust/worker.js)
    const hasDoc = typeof document !== 'undefined';
    if (!size || (img.width | 0) < size * 6 || (!hasDoc && typeof OffscreenCanvas !== 'function')) return null;
    const cv = hasDoc ? document.createElement('canvas') : new OffscreenCanvas(size, size);
    cv.width = size; cv.height = size;
    const cx = cv.getContext('2d');
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (let f = 0; f < 6; f++) {
      cx.clearRect(0, 0, size, size);
      cx.drawImage(img, f * size, 0, size, size, 0, 0, size, size);
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    const bytes = size * size * 24;
    this.textures.set(id, { tex, bytes });
    this.lib.release?.(key, half);
    this.stats.textures++;
    this.stats.texBytes += bytes;
    return tex;
  }

  /**
   * (fork) Copy the bound framebuffer's viewport into the grab texture (a GrabPass: Disturb GrabPass / GrabPassOnce).
   * @returns {number[]} the viewport [x, y, w, h]
   */
  _grabFrame(unit) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    const vp = gl.getParameter(gl.VIEWPORT);
    const w = vp[2] | 0, h = vp[3] | 0;
    if (!this.grabTex) {
      this.grabTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.grabTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.grabW = 0; this.grabH = 0;
    } else gl.bindTexture(gl.TEXTURE_2D, this.grabTex);
    if (this.grabW !== w || this.grabH !== h) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.stats.texBytes += (w * h - this.grabW * this.grabH) * 4;
      this.grabW = w; this.grabH = h;
    }
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, vp[0], vp[1], w, h);
    this.grabVp = [vp[0], vp[1], w, h];
    return this.grabVp;
  }

  /** The GL texture of an fx texture key (null while its image loads). */
  texture(key, half) {
    const id = `${key}|${half ? 1 : 0}`;
    const t = this.textures.get(id);
    if (t) return t.tex;
    const src = this.lib.texture(key, half);
    if (!src || !src.image) return null;
    const gl = this.gl, img = src.image, info = src.info || {};
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // Unity samples v = 0 at the image's bottom row (an ImageBitmap arrives flipped already: WebGL ignores FLIP_Y for
    // bitmaps); textures are straight alpha (no premultiplication on upload)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !src.flipped);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    const wrap = (w) => (w === 'clamp' ? gl.CLAMP_TO_EDGE : w === 'mirror' || w === 'mirrorOnce' ? gl.MIRRORED_REPEAT : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap(info.wrapU));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap(info.wrapV));
    const point = info.filter === 'point';
    const mips = (info.mips || 1) > 1 && !point;
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, point ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, point ? gl.NEAREST : mips ? (info.filter === 'trilinear' ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_NEAREST) : gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
    const bytes = (img.width || 1) * (img.height || 1) * 4 * (mips ? 1.34 : 1);
    this.textures.set(id, { tex, bytes });
    // the decoded image is on the GPU now: the library lets it go (it is decoded again only after a context loss)
    this.lib.release?.(key, half);
    this.stats.textures++;
    this.stats.texBytes += bytes;
    return tex;
  }

  /** GPU copy of a mesh (null while it loads). */
  mesh(key) {
    let m = this.meshes.get(key);
    if (m !== undefined) return m;
    const data = this.lib.mesh(key);
    if (!data) return null;
    const gl = this.gl;
    const P = data.positions || [], nv = (P.length / 3) | 0;
    if (!nv) { this.meshes.set(key, null); return null; }
    // (fork) a mesh with tangents or a second UV set (Poker-Reflect's cards) also carries them: 18 floats a vertex
    const T = Array.isArray(data.tangents) ? data.tangents : null, U1 = Array.isArray(data.uv1) ? data.uv1 : null;
    const K = T || U1 ? 18 : 12;
    const v = new Float32Array(nv * K);
    for (let i = 0; i < nv; i++) {
      v[i * K] = P[i * 3]; v[i * K + 1] = P[i * 3 + 1]; v[i * K + 2] = P[i * 3 + 2];
      const N = data.normals; v[i * K + 3] = N ? N[i * 3] : 0; v[i * K + 4] = N ? N[i * 3 + 1] : 0; v[i * K + 5] = N ? N[i * 3 + 2] : 1;
      const U = data.uv0; v[i * K + 6] = U ? U[i * 2] : 0; v[i * K + 7] = U ? U[i * 2 + 1] : 0;
      const C = data.colors; v[i * K + 8] = C ? C[i * 4] : 1; v[i * K + 9] = C ? C[i * 4 + 1] : 1; v[i * K + 10] = C ? C[i * 4 + 2] : 1; v[i * K + 11] = C ? C[i * 4 + 3] : 1;
      if (K === 18) {
        v[i * K + 12] = T ? T[i * 4] : 0; v[i * K + 13] = T ? T[i * 4 + 1] : 0; v[i * K + 14] = T ? T[i * 4 + 2] : 0; v[i * K + 15] = T ? T[i * 4 + 3] : 1;
        v[i * K + 16] = U1 ? U1[i * 2] : 0; v[i * K + 17] = U1 ? U1[i * 2 + 1] : 0;
      }
    }
    const subs = Array.isArray(data.submeshes) ? data.submeshes : [];
    let total = 0;
    for (const s of subs) total += s.length;
    const big = nv > 65535;
    const idx = big ? new Uint32Array(total) : new Uint16Array(total);
    const sub = [];
    let o = 0;
    for (const s of subs) { idx.set(s, o); sub.push({ first: o, count: s.length }); o += s.length; }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    const SB = K * 4;
    gl.enableVertexAttribArray(LOC.pos); gl.vertexAttribPointer(LOC.pos, 3, gl.FLOAT, false, SB, 0);
    gl.enableVertexAttribArray(LOC.nrm); gl.vertexAttribPointer(LOC.nrm, 3, gl.FLOAT, false, SB, 12);
    gl.enableVertexAttribArray(LOC.uv); gl.vertexAttribPointer(LOC.uv, 2, gl.FLOAT, false, SB, 24);
    gl.enableVertexAttribArray(LOC.vcol); gl.vertexAttribPointer(LOC.vcol, 4, gl.FLOAT, false, SB, 32);
    if (K === 18) {
      gl.enableVertexAttribArray(LOC_TAN); gl.vertexAttribPointer(LOC_TAN, 4, gl.FLOAT, false, SB, 48);
      gl.enableVertexAttribArray(LOC_UV1); gl.vertexAttribPointer(LOC_UV1, 2, gl.FLOAT, false, SB, 64);
    }
    gl.bindVertexArray(null);
    m = { vao, vbo, ibo, sub, type: big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, size: big ? 4 : 2 };
    this.meshes.set(key, m);
    return m;
  }

  /**
   * Upload a frame's geometry (geom.js FrameData); (fork, 2026-12-13) its GPU-expanded particles rendered after the
   * CPU-built quads (gpuparticles.js; `cam` the frame's geom.js cameraBasis, `host` the target to restore after its
   * pass: ParticleExpander.run).
   */
  upload(fd, cam = null, host = null) {
    const gl = this.gl;
    if (fd.nq || fd.nm || fd.ng) unpackRaw(gl);   // floats as they are (Pixi may have left UNPACK_PREMULTIPLY_ALPHA on)
    const qt = fd.nq * QUAD_STRIDE / 4;
    if (fd.nq || fd.ng) this._instUpload(this.instQuad, fd.quad, qt, qt + fd.ng * QUAD_STRIDE / 4);
    if (fd.ng && this.expander && cam && host) {
      try { this.expander.run(fd, cam, this.instQuad.tex, qt, this.instQuad.ring[this.instQuad.k].rows, host); } catch (err) {
        // the CPU path from the next frame on (this frame's expanded quads are left unwritten)
        this.expander.ok = false;
        console.warn('[fx] GPU particles unavailable', err);
      }
    }
    if (fd.nm) this._instUpload(this.instMesh, fd.mesh, fd.nm * MESH_STRIDE / 4);
    if (fd.ns) { gl.bindBuffer(gl.ARRAY_BUFFER, this.stripVbo); gl.bufferData(gl.ARRAY_BUFFER, fd.strip.subarray(0, fd.ns * STRIP_STRIDE), gl.STREAM_DRAW); }
    if (fd.ni) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.stripIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, fd.index.subarray(0, fd.ni), gl.STREAM_DRAW);
    }
    this.stats.quads = fd.nq; this.stats.meshes = fd.nm;
  }

  /**
   * (fork) A frame's records (`texels` RGBA texels of `data`) into an instance texture, INST_ROW texels a row: whole rows,
   * then the last row's part, into the ring's next texture (`it.tex` from then on), with room for `room` texels. A
   * texture grows (doubling) and is never shrunk.
   */
  _instUpload(ring, data, texels, room = texels) {
    const gl = this.gl, W = INST_ROW, rows = Math.ceil(Math.max(texels, room) / W);
    ring.k = (ring.k + 1) % INST_RING;
    const it = ring.ring[ring.k] || (ring.ring[ring.k] = { tex: null, rows: 0 });
    gl.activeTexture(gl.TEXTURE0 + this.instUnit);
    if (!it.tex) {
      it.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, it.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else gl.bindTexture(gl.TEXTURE_2D, it.tex);
    if (it.rows < rows) {
      const cap = Math.max(rows, it.rows * 2, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, cap, 0, gl.RGBA, gl.FLOAT, null);
      this.stats.texBytes += (cap - it.rows) * W * 16;
      it.rows = cap;
    }
    const full = Math.floor(texels / W), rem = texels - full * W;
    if (full) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, full, gl.RGBA, gl.FLOAT, data, 0);
    if (rem) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, full, rem, 1, gl.RGBA, gl.FLOAT, data, full * W * 4);
    ring.tex = it.tex;
  }

  /** The board heightfield (board-space triangles [x, y, z, …]) for the depth pre-pass. */
  setHeightfield(tris) {
    const gl = this.gl;
    if (!this.hfVao) {
      this.hfVao = gl.createVertexArray();
      this.hfVbo = gl.createBuffer();
      gl.bindVertexArray(this.hfVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.hfVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.hfVbo);
    gl.bufferData(gl.ARRAY_BUFFER, tris, gl.STATIC_DRAW);
    this.hfCount = (tris.length / 3) | 0;
  }

  /** Indexed board-space opaque scene geometry (Float32 positions + Uint16/Uint32 indices) for the depth pre-pass. */
  setSceneDepth(position, index) {
    const gl = this.gl;
    if (!position || !index || !index.length) {
      this.sceneIdxCount = 0;
      return;
    }
    if (!this.sceneVao) {
      this.sceneVao = gl.createVertexArray();
      this.sceneVbo = gl.createBuffer();
      this.sceneIbo = gl.createBuffer();
      gl.bindVertexArray(this.sceneVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.sceneVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sceneIbo);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sceneVbo);
    gl.bufferData(gl.ARRAY_BUFFER, position, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sceneIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    this.sceneIdxCount = index.length | 0;
    this.sceneIdxType = index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
  }

  /** Clear the depth buffer and write the scene / heightfield geometry into it (no colour). */
  depthPrepass(vpBoard) {
    const gl = this.gl;
    if (!this.hasDepth || (!this.depthProg && !this._depthBuild)) return;
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    // (fork) waits for the depth program's background build (a cleared depth buffer meanwhile)
    if ((!this.sceneIdxCount && !this.hfCount) || !this._depthReady()) return;
    gl.useProgram(this.depthProg);
    gl.uniformMatrix4fv(this.depthVp, false, vpBoard);
    gl.colorMask(false, false, false, false);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 2);
    if (this.sceneIdxCount > 0) {
      gl.bindVertexArray(this.sceneVao);
      gl.drawElements(gl.TRIANGLES, this.sceneIdxCount, this.sceneIdxType, 0);
    }
    if (this.hfCount > 0) {
      gl.bindVertexArray(this.hfVao);
      gl.drawArrays(gl.TRIANGLES, 0, this.hfCount);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);
  }

  /**
   * Draw items (already sorted). frame = { vp (Unity → clip), cam (Unity camera position), time, half, pass }.
   */
  draw(items, frame) {
    const gl = this.gl;
    // a mask up the Pixi tree may have scissor / stencil on: kept as they are (the effects layers are never masked)
    gl.enable(gl.BLEND);
    gl.frontFace(gl.CW);
    let lastProg = null, lastState = null;
    let curVao = null;                // (fork) the VAO bound now: bound again only on a change
    const time = frame.time;
    const tv = [time / 20, time, time * 2, time * 3];
    let lastMat = null, lastOv = null, screenVp = null;
    // (fork, 2026-12-12) what each texture unit holds in this pass (2D / cube): a unit is bound again only when the
    // draw wants another texture there. Anything that binds on its own — a texture or cube uploaded on first use, the
    // GrabPass copy — empties the record (an upload binds on the active unit, then unbinds).
    const b2 = this._bound2 || (this._bound2 = []), bc = this._boundCube || (this._boundCube = []);
    b2.length = 0; bc.length = 0;
    const bind = (e) => {
      const rec = e.cube ? bc : b2;
      if (rec[e.unit] === e.glTex) return;
      gl.activeTexture(gl.TEXTURE0 + e.unit);
      gl.bindTexture(e.cube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, e.glTex);
      rec[e.unit] = e.glTex;
    };
    // (fork) one draw of an item with a material: its own, then a second pass's (Unlit-Outline's hull) if it has one
    const drawOne = (it, mat) => {
      const kind = it.kind;
      const rec = this.program(kind, mat);
      if (!rec) return;
      const plan = this._plan(rec, mat);
      // textures first: a draw whose texture is still loading is skipped (no white flash)
      let ready = true;
      const uploaded = this.stats.texBytes;
      for (const e of plan.tex) {
        e.glTex = e.key ? (e.cube ? this._cubeTexture(e.key, frame.half) : this.texture(e.key, frame.half)) : e.fallback;
        if (!e.glTex) { ready = false; break; }
      }
      if (this.stats.texBytes !== uploaded) { b2.length = 0; bc.length = 0; }
      if (!ready) return;
      let mesh = null;
      if (kind === 'mesh') {
        const known = this.meshes.size;
        mesh = this.mesh(it.meshKey);
        if (this.meshes.size !== known) curVao = null;   // a mesh built on first use bound its own VAO (then none)
        if (!mesh || !mesh.sub[it.submesh]) return;
      }
      if (rec !== lastProg) {
        gl.useProgram(rec.prog);
        lastProg = rec;
        lastMat = null;
        if (rec.inst && !rec.instSet) { gl.uniform1i(rec.inst, this.instUnit); rec.instSet = true; }
        if (rec.pass !== frame.pass) {
          gl.uniformMatrix4fv(rec.vp, false, frame.vp);
          rec.pass = frame.pass;
          if (rec.time) gl.uniform4fv(rec.time, tv);
          if (rec.camPos) gl.uniform3fv(rec.camPos, frame.cam);
        }
      }
      // material uniforms (overrides from clips / UV tweeners first): all of them for another material; for the same
      // material with other overrides only the uniforms either set names (the textures are bound again regardless:
      // another frame's upload may have rebound a unit)
      const ov = it.ov;
      if (mat !== lastMat) {
        // a sampler's unit is the program's own state: set once per program and unit
        const su = rec.samplerUnits || (rec.samplerUnits = new Map());
        for (const e of plan.tex) { bind(e); if (su.get(e.loc) !== e.unit) { gl.uniform1i(e.loc, e.unit); su.set(e.loc, e.unit); } }
        for (const e of plan.f) {
          const o = ov ? ov[e.name] : undefined;
          gl.uniform1f(e.loc, typeof o === 'number' ? o : e.value);
        }
        for (const e of plan.v) {
          const o = ov ? ov[e.name] : undefined;
          const v = Array.isArray(o) ? o : e.value;
          gl.uniform4f(e.loc, v[0], v[1], v[2], v[3]);
        }
        lastMat = mat; lastOv = ov;
      } else {
        for (const e of plan.tex) bind(e);
        if (ov !== lastOv) {
          for (const e of plan.f) {
            if (!(ov && e.name in ov) && !(lastOv && e.name in lastOv)) continue;
            const o = ov ? ov[e.name] : undefined;
            gl.uniform1f(e.loc, typeof o === 'number' ? o : e.value);
          }
          for (const e of plan.v) {
            if (!(ov && e.name in ov) && !(lastOv && e.name in lastOv)) continue;
            const o = ov ? ov[e.name] : undefined;
            const v = Array.isArray(o) ? o : e.value;
            gl.uniform4f(e.loc, v[0], v[1], v[2], v[3]);
          }
          lastOv = ov;
        }
      }
      // (fork) the dynamic illustrations' frame-level inputs (glsl-l2d.js): the frame copy of a GrabPass (an unnamed one
      // before each renderer, a named one once per frame), the viewport, the camera's rotation, the particle system's
      // world position (FxGetParticleSystemPosWS: `it.psPos` when the effect gives it)
      if (rec.grab) {
        const once = mat.grab === 'once';
        if (!once || this._grabOnce !== frame.time || !this.grabVp) { this._grabFrame(rec.grab.unit); if (once) this._grabOnce = frame.time; }
        const vp = this.grabVp;
        gl.activeTexture(gl.TEXTURE0 + rec.grab.unit); gl.bindTexture(gl.TEXTURE_2D, this.grabTex); gl.uniform1i(rec.grab.loc, rec.grab.unit);
        b2.length = 0; bc.length = 0; b2[rec.grab.unit] = this.grabTex;
        if (rec.grabParams) gl.uniform4f(rec.grabParams, vp[0], vp[1], frame.grabFlipY ?? -1, 0);
        if (rec.grabSize) gl.uniform4f(rec.grabSize, 1 / vp[2], 1 / vp[3], vp[2], vp[3]);
      }
      // (fork) the viewport read once per draw() (getParameter waits for the GPU; it cannot change between these draws)
      if (rec.screen) { const vp = screenVp || (screenVp = gl.getParameter(gl.VIEWPORT)); gl.uniform4f(rec.screen, vp[2], vp[3], 1 + 1 / vp[2], 1 + 1 / vp[3]); }
      if (rec.viewRot) gl.uniformMatrix3fv(rec.viewRot, false, frame.viewRot || VIEW_ROT);
      if (rec.invViewRot) gl.uniformMatrix3fv(rec.invViewRot, true, frame.viewRot || VIEW_ROT);
      if (rec.psPos && it.psPos) gl.uniform4f(rec.psPos, it.psPos[0], it.psPos[1], it.psPos[2], 0);
      const st = mat.state;
      if (st !== lastState) { this._state(st, mat.family); lastState = st; }
      if (kind === 'quad' || kind === 'mesh') {
        // the frame's records on the instance unit, the draw's first record as u_instBase (glsl.js INST_FETCH)
        const inst = (kind === 'quad' ? this.instQuad : this.instMesh).tex;
        if (b2[this.instUnit] !== inst) { gl.activeTexture(gl.TEXTURE0 + this.instUnit); gl.bindTexture(gl.TEXTURE_2D, inst); b2[this.instUnit] = inst; }
        gl.uniform1i(rec.instBase, it.first);
        if (kind === 'quad') {
          if (curVao !== this.quadVao) { gl.bindVertexArray(this.quadVao); curVao = this.quadVao; }
          gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, it.count);
          this.stats.tris += it.count * 2;
        } else {
          if (curVao !== mesh.vao) { gl.bindVertexArray(mesh.vao); curVao = mesh.vao; }
          const s = mesh.sub[it.submesh];
          gl.drawElementsInstanced(gl.TRIANGLES, s.count, mesh.type, s.first * mesh.size, it.count);
          this.stats.tris += (s.count / 3) * it.count;
        }
      } else {
        if (curVao !== this.stripVao) { gl.bindVertexArray(this.stripVao); curVao = this.stripVao; }
        gl.drawElements(gl.TRIANGLES, it.count, gl.UNSIGNED_INT, it.first * 4);
        this.stats.tris += it.count / 3;
      }
      this.stats.draws++;
    };
    for (const it of items) {
      drawOne(it, it.mat);
      if (it.mat.second) drawOne(it, it.mat.second);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
  }

  /** Render state of a material pass (see the header for the alpha factors). */
  _state(st, family) {
    const gl = this.gl;
    const f = (b) => GL_BLEND(gl, b);
    let src = f(st.src), dst = f(st.dst), srcA, dstA;
    if (family === 'multiply' || st.src === BLEND.DstColor || (st.src === BLEND.Zero && st.dst === BLEND.SrcColor)) {
      src = gl.ZERO; dst = gl.SRC_COLOR; srcA = gl.ONE; dstA = gl.ONE_MINUS_SRC_ALPHA;
    } else if (st.dst === BLEND.OneMinusSrcAlpha || st.dst === BLEND.Zero) { srcA = gl.ONE; dstA = gl.ONE_MINUS_SRC_ALPHA; }
    else { srcA = gl.ZERO; dstA = gl.ONE; }
    if (this.rtAlpha) {
      const t = rtAlphaFactors(st.srcA, st.dstA);
      if (t) { srcA = t[0] ? gl.ONE : gl.ZERO; dstA = t[1] ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE; }
    }
    gl.blendFuncSeparate(src, dst, srcA, dstA);
    const op = st.op === 'Sub' ? gl.FUNC_SUBTRACT : st.op === 'RevSub' ? gl.FUNC_REVERSE_SUBTRACT : st.op === 'Min' ? gl.MIN : st.op === 'Max' ? gl.MAX : gl.FUNC_ADD;
    gl.blendEquationSeparate(op, gl.FUNC_ADD);
    if (st.zTest && this.hasDepth) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(DEPTH_FUNC(gl, st.zTest));
      gl.depthMask(!!st.zWrite);
    } else { gl.disable(gl.DEPTH_TEST); gl.depthMask(false); }
    if (st.cull === 'Back') { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
    else if (st.cull === 'Front') { gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); }
    else gl.disable(gl.CULL_FACE);
    // alpha is always written: it is the effect canvas's coverage over the board (see the header)
    const cm = st.colorMask;
    gl.colorMask(!!(cm & 8), !!(cm & 4), !!(cm & 2), true);
  }

  /** Free one texture (and its cube copy) on the GPU; drawn again, it loads again (the library forgets it was there). */
  dropTexture(key, half) {
    const gl = this.gl;
    for (const id of [`${key}|${half ? 1 : 0}`, `${key}|${half ? 1 : 0}|cube`]) {
      const t = this.textures.get(id);
      if (!t) continue;
      gl.deleteTexture(t.tex);
      this.textures.delete(id);
      this.stats.textures = Math.max(0, this.stats.textures - 1);
      this.stats.texBytes = Math.max(0, this.stats.texBytes - (t.bytes || 0));
    }
    this.lib.onGpu?.delete(`${key}|${half ? 1 : 0}`);
  }

  /** Free GPU memory of textures not used for `ttl` frames (called by the system between battles). */
  dropTextures() {
    const gl = this.gl;
    for (const t of this.textures.values()) gl.deleteTexture(t.tex);
    this.textures.clear();
    this.lib.forgetGpu?.();
    this.stats.textures = 0; this.stats.texBytes = 0;
  }

  destroy() {
    const gl = this.gl;
    this.dropTextures();
    for (const r of this.programs.values()) {
      if (r?.building) { gl.deleteShader(r.building.v); gl.deleteShader(r.building.f); gl.deleteProgram(r.building.prog); } else if (r) gl.deleteProgram(r.prog);
    }
    this.programs.clear();
    for (const m of this.meshes.values()) if (m) { gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.vbo); gl.deleteBuffer(m.ibo); }
    this.meshes.clear();
    for (const t of Object.values(this.defaults)) gl.deleteTexture(t);
    for (const b of [this.cornerVbo, this.cornerIbo, this.stripVbo, this.stripIbo, this.hfVbo, this.sceneVbo, this.sceneIbo]) if (b) gl.deleteBuffer(b);
    for (const r of [this.instQuad, this.instMesh]) for (const it of r.ring) if (it.tex) gl.deleteTexture(it.tex);
    if (this.expander) this.expander.destroy();
    for (const v of [this.quadVao, this.stripVao, this.hfVao, this.sceneVao]) if (v) gl.deleteVertexArray(v);
    if (this.depthProg) gl.deleteProgram(this.depthProg);
    if (this._depthBuild) { gl.deleteProgram(this._depthBuild.prog); gl.deleteShader(this._depthBuild.v); gl.deleteShader(this._depthBuild.f); this._depthBuild = null; }
    if (this.grabTex) { gl.deleteTexture(this.grabTex); this.grabTex = null; this.grabVp = null; }
  }
}

const ST1 = [1, 1, 0, 0], ROT1 = [1, 0, 0, 1], V0 = [0, 0, 0, 0];
// (fork) uniforms draw() sets per frame or item, not from the material (glsl-l2d.js)
const FRAME_UNIFORMS = new Set(['_GrabTexture', '_GrabParams', '_GrabSize', '_ScreenParams', '_ViewRot', '_InvViewRot']);
// Unity's world → view rotation of a camera with no rotation (view space looks down −z): diag(1, 1, −1), column-major
const VIEW_ROT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, -1]);
// attribute locations of a mesh's tangent and second UV set (glsl-l2d.js vertex extra 'tangent')
const LOC_TAN = 13, LOC_UV1 = 14;

/**
 * (fork) A material's official alpha factors on a transmittance target (T' = srcA·a + dstA·T) as factors on our
 * coverage C = 1 − T: [srcOne, dstOneMinusSrcAlpha] (C' = (srcOne ? a : 0) + C·(dstOneMinusSrcAlpha ? 1 − a : 1)),
 * or null when there is no exact equivalent (the caller keeps its default).
 */
export function rtAlphaFactors(srcA, dstA) {
  if (dstA === BLEND.OneMinusSrcAlpha && srcA === BLEND.Zero) return [true, true];   // T(1 − a)      → a + C(1 − a)
  if (dstA === BLEND.OneMinusSrcAlpha && srcA === BLEND.One) return [false, true];   // a + T(1 − a)  → C(1 − a)
  if (dstA === BLEND.One && srcA === BLEND.Zero) return [false, false];               // T             → C
  return null;
}

function GL_BLEND(gl, b) {
  switch (b) {
    case BLEND.Zero: return gl.ZERO;
    case BLEND.One: return gl.ONE;
    case BLEND.DstColor: return gl.DST_COLOR;
    case BLEND.SrcColor: return gl.SRC_COLOR;
    case BLEND.OneMinusDstColor: return gl.ONE_MINUS_DST_COLOR;
    case BLEND.SrcAlpha: return gl.SRC_ALPHA;
    case BLEND.OneMinusSrcColor: return gl.ONE_MINUS_SRC_COLOR;
    case BLEND.DstAlpha: return gl.DST_ALPHA;
    case BLEND.OneMinusDstAlpha: return gl.ONE_MINUS_DST_ALPHA;
    case BLEND.SrcAlphaSaturate: return gl.SRC_ALPHA_SATURATE;
    case BLEND.OneMinusSrcAlpha: return gl.ONE_MINUS_SRC_ALPHA;
    default: return gl.ONE;
  }
}

function DEPTH_FUNC(gl, z) {
  switch (z) {
    case 'never': return gl.NEVER;
    case 'less': return gl.LESS;
    case 'equal': return gl.EQUAL;
    case 'greater': return gl.GREATER;
    case 'notequal': return gl.NOTEQUAL;
    case 'gequal': return gl.GEQUAL;
    default: return gl.LEQUAL;
  }
}
