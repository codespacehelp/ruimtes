import { useEffect, useRef } from "react";
import type { Item } from "../types";
import {
  computeProjectiveWeights,
  type ProjectedFaceQuad,
} from "./geometry";

interface QuadWarpCanvasProps {
  faces: ProjectedFaceQuad[];
  itemsById: Map<number, Item>;
  background: string;
  showTestPattern: boolean;
  showEmptyFaces?: boolean;
  selectedFaceKey?: string | null;
  className?: string;
}

const VERTEX_SHADER = `
  attribute vec2 a_pos;
  attribute float a_w;
  attribute vec3 a_uvq;
  attribute vec3 a_localq;

  varying vec3 v_uvq;
  varying vec3 v_localq;

  void main() {
    gl_Position = vec4(a_pos, 0.0, a_w);
    v_uvq = a_uvq;
    v_localq = a_localq;
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;

  uniform sampler2D u_tex;
  uniform float u_hasTex;
  uniform float u_opacity;
  uniform float u_showTestPattern;
  uniform float u_showEmptyFace;
  uniform float u_isSelected;

  varying vec3 v_uvq;
  varying vec3 v_localq;

  void main() {
    vec2 uv = v_uvq.xy / v_uvq.z;
    vec2 luv = v_localq.xy / v_localq.z;

    // Default to opaque black so closer boxes occlude farther boxes on the beamer
    vec4 color = vec4(0.0, 0.0, 0.0, 1.0);

    if (u_hasTex > 0.5) {
      if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
        vec4 texColor = texture2D(u_tex, uv);
        color = vec4(texColor.rgb * texColor.a * u_opacity, 1.0);
      }
    } else if (u_showEmptyFace > 0.5) {
      color = vec4(0.14, 0.14, 0.16, 1.0);
    }

    if (u_showTestPattern > 0.5) {
      float edge = min(min(luv.x, 1.0 - luv.x), min(luv.y, 1.0 - luv.y));
      float border = step(edge, 0.032);

      vec2 g = abs(fract(luv * 4.0 - 0.5) - 0.5);
      float gridLine = 1.0 - step(0.035, min(g.x, g.y));

      float d1 = abs(luv.x - luv.y);
      float d2 = abs(luv.x - (1.0 - luv.y));
      float diag = 1.0 - step(0.015, min(d1, d2));

      float distC = length(luv - vec2(0.5, 0.5));
      float ring = step(abs(distC - 0.16), 0.015);

      vec3 patternCol = u_isSelected > 0.5
        ? vec3(1.0, 0.85, 0.15)
        : vec3(1.0, 1.0, 1.0);

      float mask = max(max(border, ring), max(gridLine * 0.45, diag * 0.7));
      vec3 baseRgb = max(vec3(0.04, 0.04, 0.05), color.rgb);
      color = vec4(mix(baseRgb, patternCol, mask), 1.0);
    } else if (u_showEmptyFace > 0.5 && u_hasTex < 0.5) {
      float edge = min(min(luv.x, 1.0 - luv.x), min(luv.y, 1.0 - luv.y));
      float border = step(edge, 0.018);
      vec3 borderCol = u_isSelected > 0.5
        ? vec3(1.0, 0.85, 0.15)
        : vec3(0.42, 0.42, 0.46);
      color = vec4(mix(color.rgb, borderCol, border), 1.0);
    }

    gl_FragColor = color;
  }
`;

function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0, 0, 0, 1];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0,
    1,
  ];
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

interface TextureEntry {
  texture: WebGLTexture | null;
  loaded: boolean;
}

export function QuadWarpCanvas({
  faces,
  itemsById,
  background,
  showTestPattern,
  showEmptyFaces = false,
  selectedFaceKey = null,
  className,
}: QuadWarpCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glStateRef = useRef<{
    gl: WebGLRenderingContext;
    program: WebGLProgram;
    buffer: WebGLBuffer;
    dummyTex: WebGLTexture;
    textures: Map<string, TextureEntry>;
    locs: {
      aPos: number;
      aW: number;
      aUvq: number;
      aLocalq: number;
      uTex: WebGLUniformLocation | null;
      uHasTex: WebGLUniformLocation | null;
      uOpacity: WebGLUniformLocation | null;
      uShowTestPattern: WebGLUniformLocation | null;
      uShowEmptyFace: WebGLUniformLocation | null;
      uIsSelected: WebGLUniformLocation | null;
    };
  } | null>(null);

  const propsRef = useRef({
    faces,
    itemsById,
    background,
    showTestPattern,
    showEmptyFaces,
    selectedFaceKey,
  });
  propsRef.current = {
    faces,
    itemsById,
    background,
    showTestPattern,
    showEmptyFaces,
    selectedFaceKey,
  };

  const renderRef = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) return;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

    const buffer = gl.createBuffer();
    if (!buffer) return;

    const dummyTex = gl.createTexture();
    if (!dummyTex) return;
    gl.bindTexture(gl.TEXTURE_2D, dummyTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0]),
    );

    const textures = new Map<string, TextureEntry>();

    glStateRef.current = {
      gl,
      program,
      buffer,
      dummyTex,
      textures,
      locs: {
        aPos: gl.getAttribLocation(program, "a_pos"),
        aW: gl.getAttribLocation(program, "a_w"),
        aUvq: gl.getAttribLocation(program, "a_uvq"),
        aLocalq: gl.getAttribLocation(program, "a_localq"),
        uTex: gl.getUniformLocation(program, "u_tex"),
        uHasTex: gl.getUniformLocation(program, "u_hasTex"),
        uOpacity: gl.getUniformLocation(program, "u_opacity"),
        uShowTestPattern: gl.getUniformLocation(program, "u_showTestPattern"),
        uShowEmptyFace: gl.getUniformLocation(program, "u_showEmptyFace"),
        uIsSelected: gl.getUniformLocation(program, "u_isSelected"),
      },
    };

    const ensureTexture = (
      url: string,
      fallbackUrl?: string | null,
    ): WebGLTexture | null => {
      const existing = textures.get(url);
      if (existing) return existing.loaded ? existing.texture : null;

      const entry: TextureEntry = { texture: null, loaded: false };
      textures.set(url, entry);

      const loadSrc = (src: string, canFallback: boolean) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          const state = glStateRef.current;
          if (!state) return;
          const tex = state.gl.createTexture();
          if (!tex) return;
          state.gl.bindTexture(state.gl.TEXTURE_2D, tex);
          state.gl.texParameteri(
            state.gl.TEXTURE_2D,
            state.gl.TEXTURE_WRAP_S,
            state.gl.CLAMP_TO_EDGE,
          );
          state.gl.texParameteri(
            state.gl.TEXTURE_2D,
            state.gl.TEXTURE_WRAP_T,
            state.gl.CLAMP_TO_EDGE,
          );
          state.gl.texParameteri(
            state.gl.TEXTURE_2D,
            state.gl.TEXTURE_MIN_FILTER,
            state.gl.LINEAR,
          );
          state.gl.texParameteri(
            state.gl.TEXTURE_2D,
            state.gl.TEXTURE_MAG_FILTER,
            state.gl.LINEAR,
          );
          state.gl.texImage2D(
            state.gl.TEXTURE_2D,
            0,
            state.gl.RGBA,
            state.gl.RGBA,
            state.gl.UNSIGNED_BYTE,
            img,
          );
          entry.texture = tex;
          entry.loaded = true;
          renderRef.current();
        };
        img.onerror = () => {
          if (canFallback && fallbackUrl && fallbackUrl !== src) {
            loadSrc(fallbackUrl, false);
          }
        };
        img.src = src;
      };

      loadSrc(url, true);
      return null;
    };

    const draw = () => {
      const state = glStateRef.current;
      if (!state) return;
      const { gl: ctx, program: prog, buffer: buf, locs, dummyTex: fallbackTex } =
        state;
      const p = propsRef.current;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const targetH = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.viewport(0, 0, canvas.width, canvas.height);
      const [br, bg, bb, ba] = hexToRgba(p.background);
      ctx.clearColor(br, bg, bb, ba);
      ctx.clear(ctx.COLOR_BUFFER_BIT);

      ctx.useProgram(prog);
      ctx.disable(ctx.BLEND);

      ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
      const stride = 9 * 4;
      ctx.enableVertexAttribArray(locs.aPos);
      ctx.vertexAttribPointer(locs.aPos, 2, ctx.FLOAT, false, stride, 0);
      ctx.enableVertexAttribArray(locs.aW);
      ctx.vertexAttribPointer(locs.aW, 1, ctx.FLOAT, false, stride, 2 * 4);
      ctx.enableVertexAttribArray(locs.aUvq);
      ctx.vertexAttribPointer(locs.aUvq, 3, ctx.FLOAT, false, stride, 3 * 4);
      ctx.enableVertexAttribArray(locs.aLocalq);
      ctx.vertexAttribPointer(locs.aLocalq, 3, ctx.FLOAT, false, stride, 6 * 4);

      ctx.activeTexture(ctx.TEXTURE0);
      ctx.uniform1i(locs.uTex, 0);
      ctx.uniform1f(locs.uShowTestPattern, p.showTestPattern ? 1 : 0);
      ctx.uniform1f(locs.uShowEmptyFace, p.showEmptyFaces ? 1 : 0);

      for (const faceQuad of p.faces) {
        const placement = faceQuad.placement;
        const item = placement ? p.itemsById.get(placement.itemId) : undefined;
        const texUrl = item ? item.potUrl || item.imageUrl : null;
        const tex = texUrl ? ensureTexture(texUrl, item?.imageUrl) : null;

        ctx.bindTexture(ctx.TEXTURE_2D, tex ?? fallbackTex);
        ctx.uniform1f(locs.uHasTex, tex ? 1 : 0);
        ctx.uniform1f(locs.uOpacity, placement?.opacity ?? 1);
        ctx.uniform1f(
          locs.uIsSelected,
          faceQuad.key === p.selectedFaceKey ? 1 : 0,
        );

        const weights = computeProjectiveWeights(faceQuad.quad);
        const u0 = placement?.flipX ? 1 : 0;
        const u1 = placement?.flipX ? 0 : 1;
        const v0 = placement?.flipY ? 1 : 0;
        const v1 = placement?.flipY ? 0 : 1;

        const verts = [
          { q: faceQuad.quad[0], w: weights[0], u: u0, v: v0, lu: 0, lv: 0 },
          { q: faceQuad.quad[1], w: weights[1], u: u1, v: v0, lu: 1, lv: 0 },
          { q: faceQuad.quad[2], w: weights[2], u: u1, v: v1, lu: 1, lv: 1 },
          { q: faceQuad.quad[3], w: weights[3], u: u0, v: v1, lu: 0, lv: 1 },
        ];

        const order = [0, 1, 2, 0, 2, 3];
        const data = new Float32Array(order.length * 9);
        for (let i = 0; i < order.length; i++) {
          const vtx = verts[order[i]];
          const cx = vtx.q.x * 2 - 1;
          const cy = 1 - vtx.q.y * 2;
          const off = i * 9;
          data[off + 0] = cx * vtx.w;
          data[off + 1] = cy * vtx.w;
          data[off + 2] = vtx.w;
          data[off + 3] = vtx.u * vtx.w;
          data[off + 4] = vtx.v * vtx.w;
          data[off + 5] = vtx.w;
          data[off + 6] = vtx.lu * vtx.w;
          data[off + 7] = vtx.lv * vtx.w;
          data[off + 8] = vtx.w;
        }

        ctx.bufferData(ctx.ARRAY_BUFFER, data, ctx.DYNAMIC_DRAW);
        ctx.drawArrays(ctx.TRIANGLES, 0, 6);
      }
    };

    renderRef.current = draw;
    draw();

    const ro = new ResizeObserver(() => draw());
    ro.observe(canvas);

    return () => {
      ro.disconnect();
      for (const entry of textures.values()) {
        if (entry.texture) gl.deleteTexture(entry.texture);
      }
      gl.deleteTexture(dummyTex);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      glStateRef.current = null;
    };
  }, []);

  useEffect(() => {
    renderRef.current();
  }, [faces, itemsById, background, showTestPattern, showEmptyFaces, selectedFaceKey]);

  return <canvas ref={canvasRef} className={className} />;
}
