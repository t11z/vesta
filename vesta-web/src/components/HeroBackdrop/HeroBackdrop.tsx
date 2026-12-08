import { useEffect, useRef } from 'react'
import styles from './HeroBackdrop.module.css'

/**
 * A slow nebula with a few stars, drawn by one fragment shader. The three
 * colours are read from the tokens (`--void`, `--accent`, `--tint-o`), so the
 * backdrop follows the theme and the tint without a colour of its own.
 */
const FRAGMENT = `precision highp float;
uniform vec2 res; uniform float t; uniform vec3 cVoid, cWarm, cCool;
float hash(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash(i), hash(i+vec3(1,0,0)), f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }
void main(){
  vec2 uv = gl_FragCoord.xy / res; float asp = res.x / res.y;
  vec3 p = vec3((uv.x - .5) * asp, uv.y - .5, 0.);
  vec3 q = p * 1.5 + vec3(t * .006, 0., t * .004);
  float w = fbm(q + fbm(q * 1.7 + 3.) * 1.6);
  float band = smoothstep(.4, .8, w), wisps = smoothstep(.48, .85, fbm(q * 2.3 + w * 2.));
  float core = exp(-length(p.xy - vec2(asp * .30, .12)) * 1.5), right = smoothstep(.15, 1., uv.x);
  vec3 c = cVoid;
  c += cWarm * band * (.03 + .34 * core);
  c += cCool * wisps * .085 * right;
  c += mix(cCool, cWarm, .5) * band * wisps * .07 * right;
  c *= 1. - .6 * smoothstep(.5, .78, fbm(q * 1.4 + 11.));
  vec2 cell = floor(gl_FragCoord.xy / 26.), fr = gl_FragCoord.xy - cell * 26.;
  float r1 = hash(vec3(cell, 1.)), r2 = hash(vec3(cell, 2.)), r3 = hash(vec3(cell, 3.));
  float d = length(fr - vec2(3. + r2 * 20., 3. + r3 * 20.));
  float star = step(.62, r1) * smoothstep(1.1 + r3 * .9, 0., d) * (.25 + .75 * pow(r2, 3.)) * (.8 + .2 * sin(t * (1. + r3 * 2.) + r1 * 40.));
  c += mix(vec3(1.), mix(cCool, cWarm, step(.5, r3)), .35) * star * (1. - .5 * band);
  gl_FragColor = vec4(c, 1.);
}`

/** A token's computed colour as linear 0..1 RGB, whatever notation it is written in. */
function tokenRGB(el: Element, name: string): [number, number, number] | null {
  const probe = document.createElement('canvas')
  probe.width = probe.height = 1
  const ctx = probe.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = getComputedStyle(el).getPropertyValue(name).trim() || '#000'
  ctx.fillRect(0, 0, 1, 1)
  const d = ctx.getImageData(0, 0, 1, 1).data
  return [d[0] / 255, d[1] / 255, d[2] / 255]
}

/** A fixed moment the still frame is drawn at, so it looks the same on every load. */
const STILL_SECONDS = 40

/**
 * The Today hero's backdrop. Purely decorative (`aria-hidden`): without WebGL,
 * or in a test's jsdom, the canvas stays empty and the hero's own gradient
 * shows instead. Reduced motion gets one still frame. The shader adds light
 * to `--void`, which only reads on a dark ground, and it reads the tokens
 * once: the caller mounts it in the dark theme only.
 */
export default function HeroBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    // No WebGL at all (jsdom, a locked-down browser): leave the canvas empty.
    if (!canvas || typeof window.WebGLRenderingContext === 'undefined') return
    let gl: WebGLRenderingContext | null = null
    try {
      gl = canvas.getContext('webgl', { antialias: false })
    } catch {
      gl = null
    }
    if (!gl) return
    const ctx = gl

    const compile = (type: number, source: string) => {
      const shader = ctx.createShader(type)
      if (!shader) return null
      ctx.shaderSource(shader, source)
      ctx.compileShader(shader)
      return shader
    }
    const vertex = compile(ctx.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }')
    const fragment = compile(ctx.FRAGMENT_SHADER, FRAGMENT)
    const program = ctx.createProgram()
    if (!vertex || !fragment || !program) return
    ctx.attachShader(program, vertex)
    ctx.attachShader(program, fragment)
    ctx.linkProgram(program)
    if (!ctx.getProgramParameter(program, ctx.LINK_STATUS)) return
    ctx.useProgram(program)

    // One triangle that covers the viewport.
    ctx.bindBuffer(ctx.ARRAY_BUFFER, ctx.createBuffer())
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), ctx.STATIC_DRAW)
    const a = ctx.getAttribLocation(program, 'a')
    ctx.enableVertexAttribArray(a)
    ctx.vertexAttribPointer(a, 2, ctx.FLOAT, false, 0, 0)

    const uniform = (name: string) => ctx.getUniformLocation(program, name)
    for (const [name, token] of [
      ['cVoid', '--void'],
      ['cWarm', '--accent'],
      ['cCool', '--tint-o'],
    ] as const) {
      const rgb = tokenRGB(canvas, token)
      if (rgb) ctx.uniform3fv(uniform(name), rgb)
    }

    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    let seconds = STILL_SECONDS
    let lastFrame = 0
    let frame = 0

    const draw = () => {
      const w = Math.round(canvas.clientWidth * dpr)
      const h = Math.round(canvas.clientHeight * dpr)
      if (w === 0 || h === 0) return
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        ctx.viewport(0, 0, w, h)
      }
      ctx.uniform2f(uniform('res'), w, h)
      ctx.uniform1f(uniform('t'), seconds)
      ctx.drawArrays(ctx.TRIANGLES, 0, 3)
      canvas.dataset.drawn = 'true'
    }

    // 20 frames a second is plenty for a drift this slow, and a hidden tab draws none.
    const loop = (ms: number) => {
      if (ms - lastFrame > 50) {
        lastFrame = ms
        seconds = STILL_SECONDS + ms / 1000
        draw()
      }
      frame = requestAnimationFrame(loop)
    }

    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null
    observer?.observe(canvas)
    draw()
    if (!still) frame = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      ctx.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }, [])

  return <canvas ref={ref} className={styles.canvas} aria-hidden="true" />
}
