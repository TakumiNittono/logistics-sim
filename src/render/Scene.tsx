/**
 * 3D の箱庭。sim の状態を「読むだけ」で描く（書き換えは必ず store.command）。
 * 動く物（人・トラック・箱の数）は useFrame で毎フレーム状態を読みにいく。
 */
import { MapControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { secOfDay } from '../sim/calendar'
import { config } from '../sim/config'
import type { GameState, Rack as RackT, Worker } from '../sim/types'
import { BAY, BAYS, DEPTH, LEVEL_Y, coldRooms, coldSpotsFor, parcelCell, pointOnPath, stagingCell, type ColdRoom } from '../sim/warehouse'
import { useGame } from '../game/store'
import { frame } from '../game/clock'
import { Baked } from './Baked'
import { tagStore } from '../ui/SceneTags'
import { PALETTE as P, labelTexture, mix, truckPose } from './util'

export function GameCanvas() {
  return (
    <Canvas
      shadows
      orthographic
      frameloop="demand"
      dpr={[1, 1.25]}
      camera={{ position: [40, 34, 46], zoom: 26, near: -200, far: 600 }}
      gl={{ antialias: true, powerPreference: 'low-power' }}
      onPointerMissed={() => useGame.getState().select(null)}
    >
      <color attach="background" args={['#eaf2f6']} />
      <Invalidator />
      <SceneRoot />
    </Canvas>
  )
}

/**
 * 3D は頼まれた時だけ描く（frameloop="demand"・ADR-0022）。時計が時間を進めた時に 1 枚描くよう、描く関数を時計に渡す。
 * カメラを動かした時・画面の部品が変わった時は、three.js 側が自分で描く。
 */
function Invalidator() {
  const invalidate = useThree((s) => s.invalidate)
  const gl = useThree((s) => s.gl)
  // 影は毎回ではなく、1 秒に 8 回ほど描き直す（影の描き直しは、画面をもう 1 枚描くのと同じ重さ）
  const lastShadow = useRef(0)
  useEffect(() => {
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
  }, [gl])
  useFrame(() => {
    const now = performance.now()
    if (now - lastShadow.current < 120) return
    lastShadow.current = now
    gl.shadowMap.needsUpdate = true
  })
  useEffect(() => {
    frame.invalidate = invalidate
    invalidate()
    return () => {
      frame.invalidate = null
    }
  }, [invalidate])
  return null
}

/**
 * 3D の「形」が変わった時だけ作り直すための鍵。
 * 動く物は useFrame で毎フレーム読むので、時計の版番号（1 秒に 5 回）では作り直さない。
 * 以前は版番号で毎回 3D 全体を作り直していて、1 回 40〜60ms 止まっていた。
 */
function structureKey(g: GameState): string {
  return [g.layout.width, g.layout.back ?? 0, g.company.name, g.company.office ? 1 : 0, g.company.wms, g.racks.map((r) => `${r.id}:${r.code}${r.zone ? `:${r.zone}` : ''}`).join(','), g.tables.map((t) => t.id).join(',')].join('|')
}

function SceneRoot() {
  const game = useGame((s) => s.game)!
  useGame((s) => (s.game ? structureKey(s.game) : ''))
  const width = game.layout.width
  return (
    <>
      <CameraRig width={width} back={game.layout.back ?? 0} />
      <Lights />
      <Baked k={`${width}|${game.layout.back ?? 0}`}>
        <Diorama width={width} back={game.layout.back ?? 0} />
        <Building game={game} />
      </Baked>
      <Zones game={game} />
      <ColdRooms game={game} />
      <RackFrames racks={game.racks} />
      <RackLabels racks={game.racks} />
      <SlotBoxes />
      <StagingBoxes />
      <Parcels />
      <Baked k={`${game.tables.map((t) => `${t.id}@${t.pos.x},${t.pos.z}`).join()}|${game.company.office}|${game.company.wms}|${game.settings.putawayPlan}|${game.settings.allocPlan}|${!!game.settings.officeAuto}`}>
        {game.tables.map((t) => (
          <PackTable key={t.id} id={t.id} x={t.pos.x} z={t.pos.z} />
        ))}
        {game.company.office && <Office game={game} />}
      </Baked>
      <Workers />
      <Trucks />
      <Placement />
      <Selected />
      <TagProjector />
    </>
  )
}

function CameraRig({ width, back }: { width: number; back: number }) {
  const ref = useRef<React.ComponentRef<typeof MapControls>>(null)
  const { camera } = useThree()
  useEffect(() => {
    const cx = width / 2
    const c = ref.current
    if (!c) return
    // 奥に広い倉庫は、真ん中を見て、全体が入るくらい引く
    const cz = 8 + back / 2
    c.target.set(cx, 0, cz)
    camera.position.set(cx + 34, 36, cz + 38)
    camera.zoom = Math.max(11, Math.min(26, 1250 / (width + 13 - back)))
    camera.updateProjectionMatrix()
    camera.lookAt(cx, 0, cz)
    c.update()
  }, [width, back, camera])
  // 開発中だけ：画面確認の道具からカメラを動かせるように
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__look = (x: number, z: number, zoom: number) => {
      const c = ref.current
      if (!c) return
      const dx = camera.position.x - c.target.x
      const dy = camera.position.y - c.target.y
      const dz = camera.position.z - c.target.z
      c.target.set(x, 0, z)
      camera.position.set(x + dx, dy, z + dz)
      camera.zoom = zoom
      camera.updateProjectionMatrix()
      c.update()
    }
  }, [camera])
  return (
    <MapControls
      ref={ref}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      minZoom={10}
      maxZoom={90}
      minPolarAngle={0.35}
      maxPolarAngle={1.15}
      screenSpacePanning={false}
    />
  )
}

/** 時刻で太陽の角度と色、夜の暗さを変える */
function Lights() {
  const sun = useRef<THREE.DirectionalLight>(null)
  const hemi = useRef<THREE.HemisphereLight>(null)
  const lamp = useRef<THREE.PointLight>(null)
  const target = useRef<THREE.Object3D>(null)
  const width = useGame((s) => s.game!.layout.width)
  const back = useGame((s) => s.game!.layout.back ?? 0)
  useEffect(() => {
    const l = sun.current
    if (!l || !target.current) return
    l.target = target.current
    const cam = l.shadow.camera
    const half = Math.max(48, (DEPTH - back) / 2 + 30)
    cam.left = -half
    cam.right = half
    cam.top = half
    cam.bottom = -half
    cam.near = 1
    cam.far = 220
    cam.updateProjectionMatrix()
  }, [width, back])
  useFrame(() => {
    const g = useGame.getState().game
    if (!g || !sun.current || !hemi.current) return
    const h = secOfDay(g.time) / 3600
    // 6時〜18時が昼。朝夕は赤く、夜は青く暗く
    const day = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI))
    const warm = Math.max(0, 1 - Math.abs(h - 6.5) / 1.5) + Math.max(0, 1 - Math.abs(h - 17.5) / 1.5)
    const angle = ((h - 6) / 12) * Math.PI
    // 太陽は東（左）から西（右）へ。高さは控えめにして、影が斜めに伸びるように
    sun.current.position.set(width / 2 - Math.cos(angle) * 28, 14 + Math.max(0.1, Math.sin(angle)) * 16, -10 + back / 2)
    sun.current.intensity = 0.25 + 2.1 * day
    sun.current.color.set(mix('#fff6e8', '#ffb37a', Math.min(1, warm)))
    hemi.current.intensity = 0.55 + 0.85 * day
    hemi.current.color.set(mix('#9db4ff', '#ffffff', day))
    if (lamp.current) lamp.current.intensity = day < 0.35 ? 60 : 0
  })
  return (
    <>
      <hemisphereLight ref={hemi} args={['#ffffff', '#b9c7a0', 1.2]} />
      <directionalLight
        ref={sun}
        castShadow
        position={[width / 2, 40, 10]}
        intensity={2}
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.04}
      />
      <object3D ref={target} position={[width / 2, 0, 8 + back / 2]} />
      <pointLight ref={lamp} position={[width / 2, 5, 7]} distance={40} decay={1.6} color="#ffe2b0" intensity={0} />
    </>
  )
}

// ───────────── 土台・道路・木 ─────────────

function Diorama({ width, back }: { width: number; back: number }) {
  const x0 = -9
  const x1 = width + 9
  const z0 = -6 + back
  const z1 = 23
  const w = x1 - x0
  const d = z1 - z0
  const trees = useMemo(() => makeTrees(x0, x1, z0, z1), [x0, x1, z0, z1])
  return (
    <group>
      {/* 模型の台座 */}
      <mesh position={[(x0 + x1) / 2, -0.75, (z0 + z1) / 2]} receiveShadow>
        <boxGeometry args={[w, 1.4, d]} />
        <meshStandardMaterial color={P.soil} roughness={1} />
      </mesh>
      <mesh position={[(x0 + x1) / 2, -1.5, (z0 + z1) / 2]}>
        <boxGeometry args={[w + 0.6, 0.2, d + 0.6]} />
        <meshStandardMaterial color={P.soilDark} roughness={1} />
      </mesh>
      <mesh position={[(x0 + x1) / 2, -0.04, (z0 + z1) / 2]} receiveShadow>
        <boxGeometry args={[w, 0.08, d]} />
        <meshStandardMaterial color={P.grass} roughness={1} />
      </mesh>
      {/* 構内（コンクリート）と道路 */}
      <mesh position={[width / 2, 0.005, 15.2]} receiveShadow rotation-x={-Math.PI / 2}>
        <planeGeometry args={[width + 6, 4.4]} />
        <meshStandardMaterial color={P.apron} roughness={0.95} />
      </mesh>
      <mesh position={[(x0 + x1) / 2, 0.01, 18.8]} receiveShadow rotation-x={-Math.PI / 2}>
        <planeGeometry args={[w, 3.6]} />
        <meshStandardMaterial color={P.road} roughness={0.9} />
      </mesh>
      {Array.from({ length: Math.floor(w / 3) }, (_, i) => (
        <mesh key={i} position={[x0 + 1.5 + i * 3, 0.02, 18.8]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[1.4, 0.12]} />
          <meshStandardMaterial color={P.roadLine} />
        </mesh>
      ))}
      {/* 歩道 */}
      <mesh position={[(x0 + x1) / 2, 0.03, 21]} receiveShadow>
        <boxGeometry args={[w, 0.06, 0.9]} />
        <meshStandardMaterial color="#e6e1d8" />
      </mesh>
      {trees.map((t, i) => (
        <Tree key={i} {...t} />
      ))}
      {[x0 + 3, width / 2, x1 - 3].map((x, i) => (
        <StreetLamp key={i} x={x} z={20.7} />
      ))}
      <Fence x0={x0 + 0.4} x1={x1 - 0.4} z={z0 + 0.4} />
      {/* 駐車場の車 */}
      {[width + 2.6, width + 5.2].map((cx, i) => (
        <Car key={cx} x={cx} z={14.4} color={i ? '#e76f51' : '#f4f1de'} />
      ))}
      {/* 空のパレットとフォークリフト */}
      <group position={[-1.6, 0, 11.5]}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} position={[0, 0.07 + i * 0.14, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.1, 0.12, 1.1]} />
            <meshStandardMaterial color="#c8a26b" roughness={1} />
          </mesh>
        ))}
      </group>
      <Forklift x={-1.8} z={8.6} />
    </group>
  )
}

/** 木の位置（種つきで毎回同じ配置） */
function makeTrees(x0: number, x1: number, z0: number, z1: number) {
  const out: { x: number; z: number; s: number; k: number }[] = []
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let x = x0 + 1.5; x < x1 - 1; x += 2.6 + rnd() * 1.5) out.push({ x, z: z0 + 1.2 + rnd() * 1.6, s: 0.8 + rnd() * 0.5, k: Math.floor(rnd() * 2) })
  for (let z = z0 + 4; z < 13; z += 3 + rnd() * 1.2) {
    out.push({ x: x0 + 1.3 + rnd(), z, s: 0.8 + rnd() * 0.4, k: Math.floor(rnd() * 2) })
    out.push({ x: x1 - 1.3 - rnd(), z, s: 0.8 + rnd() * 0.4, k: Math.floor(rnd() * 2) })
  }
  for (let x = x0 + 2; x < x1 - 1; x += 3.4 + rnd() * 2) out.push({ x, z: z1 - 1.3, s: 0.7 + rnd() * 0.3, k: 1 })
  return out
}

function Car({ x, z, color }: { x: number; z: number; color: string }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.42, 0]} castShadow>
        <boxGeometry args={[1.5, 0.5, 2.7]} />
        <meshStandardMaterial color={color} roughness={0.45} />
      </mesh>
      <mesh position={[0, 0.85, -0.15]} castShadow>
        <boxGeometry args={[1.3, 0.45, 1.4]} />
        <meshStandardMaterial color="#bfe3f5" roughness={0.2} />
      </mesh>
      {[-0.7, 0.7].flatMap((dx) =>
        [-0.85, 0.85].map((dz) => (
          <mesh key={`${dx}${dz}`} position={[dx, 0.22, dz]} rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[0.22, 0.22, 0.18, 12]} />
            <meshStandardMaterial color="#1f2937" />
          </mesh>
        )),
      )}
    </group>
  )
}

function Forklift({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]} rotation-y={0.4}>
      <mesh position={[0, 0.45, 0]} castShadow>
        <boxGeometry args={[0.9, 0.6, 1.3]} />
        <meshStandardMaterial color="#f2b134" roughness={0.5} />
      </mesh>
      <mesh position={[0, 1.15, -0.15]} castShadow>
        <boxGeometry args={[0.85, 0.06, 0.9]} />
        <meshStandardMaterial color="#374151" />
      </mesh>
      {[-0.38, 0.38].map((dx) => (
        <mesh key={dx} position={[dx, 0.8, 0.25]}>
          <boxGeometry args={[0.05, 0.7, 0.05]} />
          <meshStandardMaterial color="#374151" />
        </mesh>
      ))}
      <mesh position={[0, 0.9, 0.75]} castShadow>
        <boxGeometry args={[0.7, 1.6, 0.08]} />
        <meshStandardMaterial color="#4b5563" />
      </mesh>
      {[-0.2, 0.2].map((dx) => (
        <mesh key={dx} position={[dx, 0.08, 1.15]}>
          <boxGeometry args={[0.1, 0.04, 0.8]} />
          <meshStandardMaterial color="#6b7280" />
        </mesh>
      ))}
      {[-0.45, 0.45].flatMap((dx) =>
        [-0.4, 0.45].map((dz) => (
          <mesh key={`${dx}${dz}`} position={[dx, 0.2, dz]} rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[0.2, 0.2, 0.15, 10]} />
            <meshStandardMaterial color="#1f2937" />
          </mesh>
        )),
      )}
    </group>
  )
}

function Tree({ x, z, s, k }: { x: number; z: number; s: number; k: number }) {
  return (
    <group position={[x, 0, z]} scale={s}>
      <mesh position={[0, 0.45, 0]} castShadow>
        <cylinderGeometry args={[0.09, 0.13, 0.9, 6]} />
        <meshStandardMaterial color={P.trunk} roughness={1} />
      </mesh>
      {k === 0 ? (
        <>
          <mesh position={[0, 1.35, 0]} castShadow>
            <coneGeometry args={[0.65, 1.3, 7]} />
            <meshStandardMaterial color={P.leaf2} roughness={0.9} flatShading />
          </mesh>
          <mesh position={[0, 1.95, 0]} castShadow>
            <coneGeometry args={[0.45, 0.9, 7]} />
            <meshStandardMaterial color={P.leaf} roughness={0.9} flatShading />
          </mesh>
        </>
      ) : (
        <mesh position={[0, 1.4, 0]} castShadow>
          <icosahedronGeometry args={[0.7, 0]} />
          <meshStandardMaterial color={P.leaf} roughness={0.9} flatShading />
        </mesh>
      )}
    </group>
  )
}

function StreetLamp({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 1.3, 0]} castShadow>
        <cylinderGeometry args={[0.05, 0.06, 2.6, 6]} />
        <meshStandardMaterial color="#5b6470" />
      </mesh>
      <mesh position={[0, 2.65, -0.2]}>
        <boxGeometry args={[0.25, 0.1, 0.5]} />
        <meshStandardMaterial color="#fff3c4" emissive="#ffe08a" emissiveIntensity={0.4} />
      </mesh>
    </group>
  )
}

function Fence({ x0, x1, z }: { x0: number; x1: number; z: number }) {
  const n = Math.floor((x1 - x0) / 1.2)
  return (
    <group>
      <mesh position={[(x0 + x1) / 2, 0.45, z]}>
        <boxGeometry args={[x1 - x0, 0.05, 0.05]} />
        <meshStandardMaterial color="#e9e4da" />
      </mesh>
      {Array.from({ length: n + 1 }, (_, i) => (
        <mesh key={i} position={[x0 + i * 1.2, 0.3, z]}>
          <boxGeometry args={[0.07, 0.6, 0.07]} />
          <meshStandardMaterial color="#e9e4da" />
        </mesh>
      ))}
    </group>
  )
}

// ───────────── 建物 ─────────────

function Building({ game }: { game: GameState }) {
  const W = game.layout.width
  const B = game.layout.back ?? 0
  const D = DEPTH
  const H = 4.2
  const low = 0.9
  const t = 0.22
  const dock = game.layout.dockDoorX
  const out = game.layout.outDoorX
  const name = game.company.name
  const sign = useMemo(() => labelTexture(name || '物流会社', '#1f3a5f', 'rgba(255,255,255,0.95)', 72), [name])
  // 手前の低い壁は、入荷口と出荷口だけ開ける
  const gaps = [
    [dock - 1.6, dock + 1.6],
    [out - 1.6, out + 1.6],
  ].sort((a, b) => a[0] - b[0])
  const segs: [number, number][] = []
  let x = 0
  for (const [a, b] of gaps) {
    if (a > x) segs.push([x, a])
    x = b
  }
  if (x < W) segs.push([x, W])
  const windows = Array.from({ length: Math.floor(W / 4) }, (_, i) => 2 + i * 4)
  return (
    <group>
      <mesh position={[W / 2, -0.02, (D + B) / 2]} receiveShadow>
        <boxGeometry args={[W, 0.06, D - B]} />
        <meshStandardMaterial color={P.floor} roughness={0.85} />
      </mesh>
      {/* 奥の高い壁（窓つき）と左の高い壁 */}
      <mesh position={[W / 2, H / 2, B - t / 2]} castShadow receiveShadow>
        <boxGeometry args={[W + t * 2, H, t]} />
        <meshStandardMaterial color={P.wall} roughness={0.9} />
      </mesh>
      <mesh position={[W / 2, H + 0.08, B - t / 2]}>
        <boxGeometry args={[W + t * 2 + 0.1, 0.16, t + 0.12]} />
        <meshStandardMaterial color={P.wallTrim} />
      </mesh>
      {windows.map((wx) => (
        <mesh key={wx} position={[wx, H * 0.68, B + 0.01]}>
          <planeGeometry args={[2.4, 0.9]} />
          <meshStandardMaterial color={P.window} roughness={0.2} metalness={0.1} />
        </mesh>
      ))}
      <mesh position={[-t / 2, H / 2, (D + B) / 2]} castShadow receiveShadow>
        <boxGeometry args={[t, H, D - B]} />
        <meshStandardMaterial color={P.wall} roughness={0.9} />
      </mesh>
      {/* 右と手前は低く切る（中が見えるように） */}
      <mesh position={[W + t / 2, low / 2, (D + B) / 2]} castShadow receiveShadow>
        <boxGeometry args={[t, low, D - B]} />
        <meshStandardMaterial color={P.wall} />
      </mesh>
      {segs.map(([a, b]) => (
        <mesh key={a} position={[(a + b) / 2, low / 2, D + t / 2]} castShadow receiveShadow>
          <boxGeometry args={[b - a, low, t]} />
          <meshStandardMaterial color={P.wall} />
        </mesh>
      ))}
      {/* 扉の上の黄色い線 */}
      {[dock, out].map((dx) => (
        <mesh key={dx} position={[dx, 0.012, D - 0.15]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[3.2, 0.18]} />
          <meshStandardMaterial color="#f2c94c" />
        </mesh>
      ))}
      {/* 社名の看板 */}
      <mesh position={[W / 2, H - 0.7, B + 0.03]}>
        <planeGeometry args={[sign.image.width / 60, sign.image.height / 60]} />
        <meshBasicMaterial map={sign} transparent />
      </mesh>
      {/* 通路の線 */}
      <mesh position={[W / 2, 0.012, 7.4]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[W - 0.6, 0.06]} />
        <meshStandardMaterial color="#f2c94c" />
      </mesh>
    </group>
  )
}

function ZoneLabel({ x, z, text, color }: { x: number; z: number; text: string; color: string }) {
  const tex = useMemo(() => labelTexture(text, color, 'rgba(255,255,255,0.85)', 56), [text, color])
  const w = tex.image.width / 90
  const h = tex.image.height / 90
  return (
    <mesh position={[x, 0.03, z]} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} />
    </mesh>
  )
}

function Zones({ game }: { game: GameState }) {
  const L = game.layout
  const zone = (x0: number, x1: number, z0: number, z1: number, color: string) => (
    <mesh position={[(x0 + x1) / 2, 0.008, (z0 + z1) / 2]} rotation-x={-Math.PI / 2} receiveShadow>
      <planeGeometry args={[x1 - x0, z1 - z0]} />
      <meshStandardMaterial color={color} roughness={0.9} />
    </mesh>
  )
  return (
    <group>
      {zone(0.2, 4.4, 8.4, 12.7, P.zoneIn)}
      {zone(4.4, 7.2, 8.4, 12.7, P.zoneInspect)}
      {zone(8.0, 12.6, 8.9, 12.7, P.zoneOffice)}
      {zone(13, 18.6, 8.4, 12.7, P.zonePack)}
      {zone(L.outbound.x - 2.2, L.outbound.x + 2.2, 8.4, 12.7, P.zoneOut)}
      <ZoneLabel x={2.3} z={8.75} text="入荷場" color="#2b6cb0" />
      <ZoneLabel x={5.8} z={8.75} text="検品" color="#1f8a8a" />
      <ZoneLabel x={15.8} z={9.2} text="梱包" color="#c05621" />
      <ZoneLabel x={L.outbound.x} z={8.75} text="出荷場" color="#2f855a" />
      <ZoneLabel x={10.3} z={9.2} text="事務所" color="#8a6a3c" />
      <ZoneLabel x={L.width / 2} z={0.5} text="保管エリア" color="#475569" />
    </group>
  )
}

// ───────────── ラックと箱 ─────────────

const RACK_LEN = BAY * BAYS
const RACK_DEPTH = 0.9
const RACK_H = 2.2

/**
 * ラックの骨組み（柱・梁・棚板）。ラックが何十台になっても軽いように、全部のラックをまとめて
 * 3 つのインスタンス描画にする（1 台ずつ部品を作ると、60 台で 1,400 回以上の描画になる）。
 * どのラックを押したかは、インスタンスの番号から分かる。
 */
const UPRIGHTS = (BAYS + 1) * 2
const BEAMS = LEVEL_Y.length * 2
const unitGeo = new THREE.BoxGeometry(1, 1, 1)
function RackFrames({ racks }: { racks: RackT[] }) {
  const select = useGame((s) => s.select)
  const up = useRef<THREE.InstancedMesh>(null)
  const beam = useRef<THREE.InstancedMesh>(null)
  const deck = useRef<THREE.InstancedMesh>(null)
  const n = Math.max(1, racks.length)
  useEffect(() => {
    if (!up.current || !beam.current || !deck.current) return
    const o = new THREE.Object3D()
    racks.forEach((rack, ri) => {
      const x = rack.pos.x
      const z0 = rack.pos.z - RACK_LEN / 2
      let k = 0
      for (let i = 0; i <= BAYS; i++)
        for (const dx of [-RACK_DEPTH / 2, RACK_DEPTH / 2]) {
          o.position.set(x + dx, RACK_H / 2, z0 + i * BAY)
          o.scale.set(0.07, RACK_H, 0.07)
          o.updateMatrix()
          up.current!.setMatrixAt(ri * UPRIGHTS + k++, o.matrix)
        }
      k = 0
      LEVEL_Y.forEach((y, li) => {
        for (const dx of [-RACK_DEPTH / 2, RACK_DEPTH / 2]) {
          o.position.set(x + dx, y + 0.02, rack.pos.z)
          o.scale.set(0.06, 0.08, RACK_LEN)
          o.updateMatrix()
          beam.current!.setMatrixAt(ri * BEAMS + k++, o.matrix)
        }
        o.position.set(x, y + 0.05, rack.pos.z)
        o.scale.set(RACK_DEPTH, 0.025, RACK_LEN)
        o.updateMatrix()
        deck.current!.setMatrixAt(ri * LEVEL_Y.length + li, o.matrix)
      })
    })
    for (const m of [up.current, beam.current, deck.current]) {
      m.count = racks.length * (m === up.current ? UPRIGHTS : m === beam.current ? BEAMS : LEVEL_Y.length)
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    }
  }, [racks, racks.length])
  const per = (m: 'up' | 'beam' | 'deck') => (m === 'up' ? UPRIGHTS : m === 'beam' ? BEAMS : LEVEL_Y.length)
  const handlers = (m: 'up' | 'beam' | 'deck') => ({
    onClick: (e: { stopPropagation: () => void; instanceId?: number }) => {
      e.stopPropagation()
      const r = racks[Math.floor((e.instanceId ?? 0) / per(m))]
      if (r) select({ kind: 'rack', id: r.id })
    },
    onPointerOver: (e: { stopPropagation: () => void }) => {
      e.stopPropagation()
      document.body.style.cursor = 'pointer'
    },
    onPointerOut: () => {
      document.body.style.cursor = ''
    },
  })
  return (
    <group>
      <instancedMesh key={`u${n}`} ref={up} args={[unitGeo, undefined, n * UPRIGHTS]} castShadow {...handlers('up')}>
        <meshStandardMaterial color={P.upright} roughness={0.6} metalness={0.2} />
      </instancedMesh>
      <instancedMesh key={`b${n}`} ref={beam} args={[unitGeo, undefined, n * BEAMS]} castShadow {...handlers('beam')}>
        <meshStandardMaterial color={P.beam} roughness={0.5} />
      </instancedMesh>
      <instancedMesh key={`d${n}`} ref={deck} args={[unitGeo, undefined, n * LEVEL_Y.length]} castShadow receiveShadow {...handlers('deck')}>
        <meshStandardMaterial color={P.deck} roughness={0.8} />
      </instancedMesh>
    </group>
  )
}

/** ラックの番号札。全部の札を 1 枚の絵にまとめて、1 回で描く */
function RackLabels({ racks }: { racks: RackT[] }) {
  const key = racks.map((r) => `${r.code}@${r.pos.x},${r.pos.z}`).join()
  const made = useMemo(() => {
    const cols = 16
    const rows = Math.max(1, Math.ceil(racks.length / cols))
    const cv = document.createElement('canvas')
    cv.width = cols * 96
    cv.height = rows * 60
    const c = cv.getContext('2d')!
    c.fillStyle = '#3d6fb6'
    c.fillRect(0, 0, cv.width, cv.height)
    c.fillStyle = '#ffffff'
    c.font = 'bold 42px sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    const pos: number[] = []
    const uv: number[] = []
    racks.forEach((r, i) => {
      const cx = i % cols
      const cy = Math.floor(i / cols)
      c.fillText(r.code, cx * 96 + 48, cy * 60 + 32)
      const x = r.pos.x + RACK_DEPTH / 2 + 0.01
      const y = RACK_H + 0.25
      const z = r.pos.z + RACK_LEN / 2 - 0.4
      const [u0, u1, v0, v1] = [cx / cols, (cx + 1) / cols, 1 - (cy + 1) / rows, 1 - cy / rows]
      // 右（+x）を向いた四角：左は手前（+z）
      const q: [number, number, number, number][] = [[z + 0.3, y - 0.19, u0, v0], [z - 0.3, y - 0.19, u1, v0], [z - 0.3, y + 0.19, u1, v1], [z + 0.3, y - 0.19, u0, v0], [z - 0.3, y + 0.19, u1, v1], [z + 0.3, y + 0.19, u0, v1]]
      for (const [pz, py, u, v] of q) {
        pos.push(x, py, pz)
        uv.push(u, v)
      }
    })
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    const tex = new THREE.CanvasTexture(cv)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    return { geo, tex }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(
    () => () => {
      made.geo.dispose()
      made.tex.dispose()
    },
    [made],
  )
  return (
    <mesh geometry={made.geo}>
      <meshBasicMaterial map={made.tex} />
    </mesh>
  )
}

const boxGeo = new THREE.BoxGeometry(1, 1, 1)
const dummy = new THREE.Object3D()
const tmpColor = new THREE.Color()
const boxColor = new Map<string, THREE.Color>()

/** 区画の箱（インスタンス描画。数に応じて 0〜3 箱） */
function SlotBoxes() {
  const ref = useRef<THREE.InstancedMesh>(null)
  // 区画 1 つに最大 3 箱。大きな倉庫（ラック 150 台・2,400 区画）でも全部出せる数
  const MAX = 7200
  const acc = useRef(0)
  useFrame((_, dt) => {
    acc.current += dt
    if (acc.current < 0.4 || !ref.current) return
    acc.current = 0
    const g = useGame.getState().game
    if (!g) return
    let n = 0
    for (const r of g.racks) {
      for (const id of r.slotIds) {
        const sl = g.slots[id]
        if (sl.actual <= 0 || !sl.skuId) continue
        const sku = g.skus[sl.skuId]
        const fill = sl.actual / sku.unitsPerSlot
        const k = fill > 0.66 ? 3 : fill > 0.33 ? 2 : 1
        let color = boxColor.get(sku.color)
        if (!color) boxColor.set(sku.color, (color = new THREE.Color(mix(P.cardboard, sku.color, 0.28))))
        const z0 = r.pos.z - RACK_LEN / 2 + sl.bay * BAY + 0.22
        for (let i = 0; i < k && n < MAX; i++) {
          dummy.position.set(r.pos.x + (i % 2 ? 0.12 : -0.12), LEVEL_Y[sl.level] + 0.22, z0 + i * 0.37 + 0.02)
          dummy.scale.set(0.34, 0.3, 0.34)
          dummy.rotation.set(0, (i % 2) * 0.08, 0)
          dummy.updateMatrix()
          ref.current.setMatrixAt(n, dummy.matrix)
          ref.current.setColorAt(n, color)
          n++
        }
      }
    }
    ref.current.count = n
    ref.current.instanceMatrix.needsUpdate = true
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true
  })
  return (
    <instancedMesh ref={ref} args={[boxGeo, undefined, MAX]} castShadow receiveShadow frustumCulled={false}>
      <meshStandardMaterial roughness={0.85} />
    </instancedMesh>
  )
}

/** 入荷場の箱（検品前は赤い札、検品済みは緑の札） */
function StagingBoxes() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const tags = useRef<THREE.InstancedMesh>(null)
  const MAX = 800
  useFrame(() => {
    const g = useGame.getState().game
    if (!g || !ref.current || !tags.current) return
    let n = 0
    let m = 0
    for (const lot of g.staging) {
      const c = stagingCell(lot.cell)
      const k = Math.min(8, lot.cases)
      for (let i = 0; i < k && n < MAX; i++) {
        dummy.position.set(c.x + (i % 2) * 0.36 - 0.18, 0.17 + Math.floor(i / 4) * 0.33, c.z + (Math.floor(i / 2) % 2) * 0.36 - 0.18)
        dummy.scale.set(0.34, 0.32, 0.34)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        ref.current.setMatrixAt(n, dummy.matrix)
        ref.current.setColorAt(n, tmpColor.set(mix(P.cardboard, g.skus[lot.skuId].color, 0.22)))
        n++
      }
      if (m < 300) {
        dummy.position.set(c.x, 0.2 + Math.ceil(k / 4) * 0.33, c.z)
        dummy.scale.set(0.16, 0.05, 0.1)
        dummy.updateMatrix()
        tags.current.setMatrixAt(m, dummy.matrix)
        tags.current.setColorAt(m, tmpColor.set(lot.state === 'unchecked' || lot.state === 'checking' ? '#e5484d' : '#30a46c'))
        m++
      }
    }
    ref.current.count = n
    tags.current.count = m
    ref.current.instanceMatrix.needsUpdate = true
    tags.current.instanceMatrix.needsUpdate = true
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true
    if (tags.current.instanceColor) tags.current.instanceColor.needsUpdate = true
  })
  return (
    <>
      <instancedMesh ref={ref} args={[boxGeo, undefined, MAX]} castShadow receiveShadow frustumCulled={false}>
        <meshStandardMaterial roughness={0.85} />
      </instancedMesh>
      <instancedMesh ref={tags} args={[boxGeo, undefined, 300]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.5} />
      </instancedMesh>
    </>
  )
}

/** 出荷場の荷物（白いテープの小箱） */
function Parcels() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const MAX = 400
  useFrame(() => {
    const g = useGame.getState().game
    if (!g || !ref.current) return
    let n = 0
    g.parcels.forEach((p, i) => {
      if (n >= MAX) return
      const c = parcelCell(g, i % 24)
      const layer = Math.floor(i / 24)
      dummy.position.set(c.x, 0.13 + layer * 0.24, c.z)
      dummy.scale.set(0.36, 0.22, 0.28)
      dummy.rotation.set(0, ((p.cell * 37) % 7) * 0.04, 0)
      dummy.updateMatrix()
      ref.current!.setMatrixAt(n, dummy.matrix)
      n++
    })
    ref.current.count = n
    ref.current.instanceMatrix.needsUpdate = true
  })
  return (
    <instancedMesh ref={ref} args={[boxGeo, undefined, MAX]} castShadow frustumCulled={false}>
      <meshStandardMaterial color="#e0b07c" roughness={0.8} />
    </instancedMesh>
  )
}

function PackTable({ id, x, z }: { id: string; x: number; z: number }) {
  const select = useGame((s) => s.select)
  const boxRef = useRef<THREE.Mesh>(null)
  const items = useRef<THREE.Group>(null)
  const open = useRef<THREE.Group>(null)
  const label = useRef<THREE.Mesh>(null)
  // 梱包の進み具合で見た目を変える：商品を台に出して照合 → 箱を開けて詰める → 封をして送り状を貼る
  useFrame(() => {
    const g = useGame.getState().game
    const t = g?.tables.find((x) => x.id === id)
    let stage = t?.busyBy ? 1 : 0
    if (g && t?.busyBy) {
      const w = g.staff.find((x) => x.id === t.busyBy)
      const st = w?.steps[w.stepIndex]
      if (w && st?.kind === 'pack' && st.dur > 0) {
        const f = (frame.simTime - (w.stepEndT - st.dur)) / st.dur
        stage = f < 0.3 ? 1 : f < 0.75 ? 2 : 3
      } else if (st?.kind === 'drop' || (st?.kind === 'walk' && w && w.stepIndex > 0 && w.steps[w.stepIndex - 1]?.kind === 'pack')) stage = 3
    }
    if (items.current) items.current.visible = stage === 1 || stage === 2
    if (open.current) open.current.visible = stage === 2
    if (boxRef.current) boxRef.current.visible = stage === 3
    if (label.current) label.current.visible = stage === 3
  })
  return (
    <group
      position={[x, 0, z]}
      onClick={(e) => {
        e.stopPropagation()
        select({ kind: 'table', id })
      }}
    >
      <mesh position={[0, 0.85, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.4, 0.06, 0.75]} />
        <meshStandardMaterial color={P.table} roughness={0.7} />
      </mesh>
      {[-0.62, 0.62].flatMap((dx) =>
        [-0.3, 0.3].map((dz) => (
          <mesh key={`${dx}${dz}`} position={[dx, 0.42, dz]} castShadow>
            <boxGeometry args={[0.05, 0.84, 0.05]} />
            <meshStandardMaterial color={P.tableLeg} />
          </mesh>
        )),
      )}
      <mesh position={[0, 0.5, 0]}>
        <boxGeometry args={[1.3, 0.03, 0.65]} />
        <meshStandardMaterial color="#d8c3a0" />
      </mesh>
      {/* 段ボールの束とテープ */}
      <mesh position={[0.45, 0.62, 0.05]} castShadow>
        <boxGeometry args={[0.4, 0.2, 0.5]} />
        <meshStandardMaterial color={P.cardboard} />
      </mesh>
      <mesh position={[-0.5, 0.92, 0.2]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.07, 0.03, 6, 12]} />
        <meshStandardMaterial color="#c9b38a" />
      </mesh>
      {/* ① 取ってきた商品を台に出して、1 個ずつ照合 */}
      <group ref={items} userData={{ live: true }} visible={false}>
        {[[-0.45, '#ef4444'], [-0.3, '#3b82f6'], [-0.15, '#22c55e']].map(([x, c]) => (
          <mesh key={x as number} position={[x as number, 0.94, -0.15]} castShadow>
            <boxGeometry args={[0.1, 0.12, 0.08]} />
            <meshStandardMaterial color={c as string} />
          </mesh>
        ))}
      </group>
      {/* ② 箱を開けて詰めている（ふたが開いている） */}
      <group ref={open} userData={{ live: true }} position={[0.05, 0.88, 0.05]} visible={false}>
        <mesh position={[0, 0.12, 0]} castShadow>
          <boxGeometry args={[0.42, 0.22, 0.34]} />
          <meshStandardMaterial color="#e0b07c" />
        </mesh>
        <mesh position={[0, 0.235, 0]}>
          <boxGeometry args={[0.38, 0.01, 0.3]} />
          <meshStandardMaterial color="#8b6a3e" />
        </mesh>
        {[-1, 1].map((sgn) => (
          <mesh key={sgn} position={[0, 0.3, sgn * 0.24]} rotation-x={sgn * 0.9}>
            <boxGeometry args={[0.42, 0.01, 0.16]} />
            <meshStandardMaterial color="#d6a46a" />
          </mesh>
        ))}
      </group>
      {/* ③ 封をして送り状を貼った箱 */}
      <mesh ref={boxRef} userData={{ live: true }} position={[0, 1.02, 0]} castShadow visible={false}>
        <boxGeometry args={[0.42, 0.28, 0.34]} />
        <meshStandardMaterial color="#e0b07c" />
      </mesh>
      <mesh ref={label} userData={{ live: true }} position={[0, 1.165, 0.02]} rotation-x={-Math.PI / 2} visible={false}>
        <planeGeometry args={[0.22, 0.14]} />
        <meshStandardMaterial color="#ffffff" />
      </mesh>
    </group>
  )
}

function Office({ game }: { game: GameState }) {
  const o = game.layout.office
  const select = useGame((s) => s.select)
  return (
    <group
      position={[o.x, 0, o.z]}
      onClick={(e) => {
        e.stopPropagation()
        select({ kind: 'office', id: 'office' })
      }}
    >
      {/* 部屋の仕切り：腰までの壁 ＋ ガラス（中が見える）。通路側の真ん中が入口 */}
      {[
        [-2.15, -0.55],
        [0.55, 2.35],
      ].map(([a, b]) => (
        <group key={a}>
          <mesh position={[(a + b) / 2, 0.45, -1.85]} castShadow>
            <boxGeometry args={[b - a, 0.9, 0.08]} />
            <meshStandardMaterial color="#e8eef3" />
          </mesh>
          <mesh position={[(a + b) / 2, 1.45, -1.85]}>
            <boxGeometry args={[b - a, 1.1, 0.03]} />
            <meshStandardMaterial color="#bfe3f5" transparent opacity={0.28} />
          </mesh>
        </group>
      ))}
      {[-2.15, 2.35].map((x) => (
        <group key={x}>
          <mesh position={[x, 0.45, 0]} castShadow>
            <boxGeometry args={[0.08, 0.9, 3.7]} />
            <meshStandardMaterial color="#e8eef3" />
          </mesh>
          <mesh position={[x, 1.45, 0]}>
            <boxGeometry args={[0.03, 1.1, 3.7]} />
            <meshStandardMaterial color="#bfe3f5" transparent opacity={0.22} />
          </mesh>
        </group>
      ))}
      {/* 枠（上の桟と柱） */}
      {[-2.15, -0.55, 0.55, 2.35].map((x) => (
        <mesh key={x} position={[x, 1.0, -1.85]}>
          <boxGeometry args={[0.06, 2.0, 0.06]} />
          <meshStandardMaterial color="#94a3b8" />
        </mesh>
      ))}
      <mesh position={[0.1, 2.02, -1.85]}>
        <boxGeometry args={[4.56, 0.06, 0.06]} />
        <meshStandardMaterial color="#94a3b8" />
      </mesh>
      {/* 複合機（入庫指示・ピッキングリストを印刷） */}
      <group position={[-1.75, 0, 1.2]}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <boxGeometry args={[0.6, 0.9, 0.5]} />
          <meshStandardMaterial color="#e5e7eb" />
        </mesh>
        <mesh position={[0, 0.93, 0.05]}>
          <boxGeometry args={[0.5, 0.06, 0.35]} />
          <meshStandardMaterial color="#64748b" />
        </mesh>
        <mesh position={[0, 0.97, 0.05]}>
          <boxGeometry args={[0.3, 0.02, 0.21]} />
          <meshStandardMaterial color="#ffffff" />
        </mesh>
      </group>
      {/* ホワイトボード（今日の入荷・冷凍は最優先） */}
      <mesh position={[2.3, 1.3, 0.2]} rotation-y={-Math.PI / 2}>
        <boxGeometry args={[1.6, 0.9, 0.04]} />
        <meshStandardMaterial color="#f8fafc" />
      </mesh>
      {game.company.wms === 'active' && (game.settings.putawayPlan === 'office' || game.settings.allocPlan === 'office' || !!game.settings.officeAuto) && <Clerk />}
      {[-1, 1].map((dx) => (
        <group key={dx} position={[dx, 0, -0.3]}>
          <mesh position={[0, 0.74, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.5, 0.05, 0.75]} />
            <meshStandardMaterial color="#c8a97e" />
          </mesh>
          {[-0.68, 0.68].map((lx) => (
            <mesh key={lx} position={[lx, 0.37, 0]}>
              <boxGeometry args={[0.05, 0.74, 0.7]} />
              <meshStandardMaterial color="#9ca3af" />
            </mesh>
          ))}
          <mesh position={[0, 1.0, -0.2]} castShadow>
            <boxGeometry args={[0.6, 0.38, 0.04]} />
            <meshStandardMaterial color="#1f2937" />
          </mesh>
          <mesh position={[0, 1.0, -0.175]}>
            <planeGeometry args={[0.54, 0.32]} />
            <meshStandardMaterial color="#7cc4f0" emissive="#3b82c4" emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[0, 0.45, 0.55]} castShadow>
            <boxGeometry args={[0.45, 0.08, 0.45]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
          <mesh position={[0, 0.75, 0.76]}>
            <boxGeometry args={[0.45, 0.5, 0.06]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
        </group>
      ))}
      <group position={[2, 0, 0.9]}>
        <mesh position={[0, 0.2, 0]} castShadow>
          <cylinderGeometry args={[0.18, 0.14, 0.4, 8]} />
          <meshStandardMaterial color="#b45309" />
        </mesh>
        <mesh position={[0, 0.65, 0]} castShadow>
          <icosahedronGeometry args={[0.35, 0]} />
          <meshStandardMaterial color={P.leaf2} flatShading />
        </mesh>
      </group>
    </group>
  )
}

/** 事務員（座って WMS の入庫指示・要対応を見ている）。動かないので焼き込む */
function Clerk() {
  return (
    <group position={[-1, 0, 0.32]}>
      {/* 脚（座っている） */}
      <mesh position={[0, 0.5, -0.12]}>
        <boxGeometry args={[0.3, 0.12, 0.42]} />
        <meshStandardMaterial color="#334155" />
      </mesh>
      {/* 胴（事務服） */}
      <mesh position={[0, 0.82, 0.05]} castShadow>
        <boxGeometry args={[0.36, 0.5, 0.22]} />
        <meshStandardMaterial color="#7c9cc4" />
      </mesh>
      {/* 頭と髪 */}
      <mesh position={[0, 1.2, 0.03]} castShadow>
        <sphereGeometry args={[0.13, 12, 10]} />
        <meshStandardMaterial color="#f1c9a5" />
      </mesh>
      <mesh position={[0, 1.25, 0.07]}>
        <sphereGeometry args={[0.135, 12, 10]} />
        <meshStandardMaterial color="#3f2d22" />
      </mesh>
      {/* 腕（キーボードへ） */}
      {[-0.2, 0.2].map((x) => (
        <mesh key={x} position={[x, 0.82, -0.15]} rotation-x={-1.1}>
          <boxGeometry args={[0.08, 0.36, 0.08]} />
          <meshStandardMaterial color="#7c9cc4" />
        </mesh>
      ))}
    </group>
  )
}

/** 冷凍冷蔵庫（ADR-0058）：腰までの断熱パネル ＋ 上は霜のついた透明の壁（中の棚が見えるように）。ラックの前の通路には、ビニールのカーテン */
function ColdRooms({ game }: { game: GameState }) {
  const rooms = coldRooms(game.layout)
  const key = rooms.map((r) => `${r.zone}${r.x0},${r.z0},${r.x1}`).join('|')
  if (rooms.length === 0) return null
  return (
    <>
      <Baked k={key}>
        {rooms.map((r) => (
          <ColdShell key={`${r.x0},${r.z0}`} r={r} />
        ))}
      </Baked>
      {rooms.map((r) => (
        <ColdGlass key={`g${r.x0},${r.z0}`} r={r} />
      ))}
    </>
  )
}

const COLD_H = 2.7
const coldGaps = (r: ColdRoom): [number, number][] => r.spots.map((sp) => [sp.pos.x + 0.6, sp.pos.x + 1.4])
function wallSegs(x0: number, x1: number, gaps: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  let x = x0
  for (const [a, b] of gaps) {
    if (a > x) out.push([x, a])
    x = Math.max(x, b)
  }
  if (x < x1) out.push([x, x1])
  return out
}

function ColdShell({ r }: { r: ColdRoom }) {
  const floor = r.zone === 'frozen' ? '#c7d2fe' : '#cfe8f7'
  const panel = '#f1f5f9'
  const segs = wallSegs(r.x0, r.x1, coldGaps(r))
  const zc = (r.z0 + r.z1) / 2
  const len = r.z1 - r.z0
  return (
    <group>
      <mesh position={[(r.x0 + r.x1) / 2, 0.011, zc]} rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[r.x1 - r.x0, len]} />
        <meshStandardMaterial color={floor} roughness={0.6} />
      </mesh>
      {/* 左右の壁 */}
      {[r.x0, r.x1].map((x) => (
        <mesh key={x} position={[x, 0.5, zc]} castShadow>
          <boxGeometry args={[0.12, 1.0, len]} />
          <meshStandardMaterial color={panel} />
        </mesh>
      ))}
      {/* 手前・奥の壁（通路の所は開ける） */}
      {[r.z0, r.z1].flatMap((z) =>
        segs.map(([a, b]) => (
          <mesh key={`${z}${a}`} position={[(a + b) / 2, 0.5, z]} castShadow>
            <boxGeometry args={[b - a, 1.0, 0.12]} />
            <meshStandardMaterial color={panel} />
          </mesh>
        )),
      )}
      {/* 柱と上の枠 */}
      {[r.x0, r.x1].flatMap((x) =>
        [r.z0, r.z1].map((z) => (
          <mesh key={`${x}${z}`} position={[x, COLD_H / 2, z]}>
            <boxGeometry args={[0.12, COLD_H, 0.12]} />
            <meshStandardMaterial color="#cbd5e1" />
          </mesh>
        )),
      )}
      {[r.z0, r.z1].map((z) => (
        <mesh key={z} position={[(r.x0 + r.x1) / 2, COLD_H, z]}>
          <boxGeometry args={[r.x1 - r.x0, 0.1, 0.12]} />
          <meshStandardMaterial color="#cbd5e1" />
        </mesh>
      ))}
      {[r.x0, r.x1].map((x) => (
        <mesh key={x} position={[x, COLD_H, zc]}>
          <boxGeometry args={[0.12, 0.1, len]} />
          <meshStandardMaterial color="#cbd5e1" />
        </mesh>
      ))}
      {/* 冷却機（奥の壁の上） */}
      <mesh position={[(r.x0 + r.x1) / 2, COLD_H + 0.25, r.z0 + 0.3]} castShadow>
        <boxGeometry args={[Math.min(1.6, r.x1 - r.x0 - 0.4), 0.4, 0.5]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.3} />
      </mesh>
    </group>
  )
}

function ColdGlass({ r }: { r: ColdRoom }) {
  const frozen = r.zone === 'frozen'
  const tint = frozen ? '#a5b4fc' : '#bae6fd'
  const zc = (r.z0 + r.z1) / 2
  const len = r.z1 - r.z0
  const segs = wallSegs(r.x0, r.x1, coldGaps(r))
  const sign = useMemo(() => labelTexture(frozen ? '❄ 冷凍 −22℃' : '冷蔵 3℃', '#ffffff', frozen ? 'rgba(67,56,202,0.95)' : 'rgba(14,165,233,0.95)', 56), [frozen])
  return (
    <group>
      {[r.x0, r.x1].map((x) => (
        <mesh key={x} position={[x, 1.0 + (COLD_H - 1.0) / 2, zc]}>
          <boxGeometry args={[0.04, COLD_H - 1.0, len]} />
          <meshStandardMaterial color={tint} transparent opacity={0.18} depthWrite={false} />
        </mesh>
      ))}
      {[r.z0, r.z1].flatMap((z) =>
        segs.map(([a, b]) => (
          <mesh key={`${z}${a}`} position={[(a + b) / 2, 1.0 + (COLD_H - 1.0) / 2, z]}>
            <boxGeometry args={[b - a, COLD_H - 1.0, 0.04]} />
            <meshStandardMaterial color={tint} transparent opacity={0.18} depthWrite={false} />
          </mesh>
        )),
      )}
      {/* 通路の入口のビニールカーテン */}
      {coldGaps(r).flatMap(([a, b]) =>
        [r.z0, r.z1].map((z) => (
          <mesh key={`${a}${z}`} position={[(a + b) / 2, (COLD_H - 0.2) / 2, z]}>
            <boxGeometry args={[b - a, COLD_H - 0.2, 0.02]} />
            <meshStandardMaterial color="#e0f2fe" transparent opacity={0.35} depthWrite={false} />
          </mesh>
        )),
      )}
      {/* 看板（手前の上） */}
      <mesh position={[(r.x0 + r.x1) / 2, COLD_H + 0.35, r.z1 + 0.08]}>
        <planeGeometry args={[sign.image.width / 170, sign.image.height / 170]} />
        <meshBasicMaterial map={sign} transparent />
      </mesh>
    </group>
  )
}

// ───────────── 人 ─────────────

function Workers() {
  const ids = useGame((s) => s.game!.staff.map((w) => w.id).join(','))
  return (
    <>
      {ids.split(',').filter(Boolean).map((id) => (
        <Person key={id} id={id} />
      ))}
    </>
  )
}

function workerPos(w: Worker, t: number) {
  if (w.move && t < w.move.t1) {
    const f = (t - w.move.t0) / Math.max(1, w.move.t1 - w.move.t0)
    const p = pointOnPath(w.move.path, f)
    const q = pointOnPath(w.move.path, Math.min(1, f + 0.02))
    return { ...p, moving: true, dir: Math.atan2(q.x - p.x, q.z - p.z) }
  }
  return { ...w.pos, moving: false, dir: null as number | null }
}

function Person({ id }: { id: string }) {
  const g0 = useGame.getState().game!
  const w0 = g0.staff.find((x) => x.id === id)!
  const root = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const legL = useRef<THREE.Mesh>(null)
  const legR = useRef<THREE.Mesh>(null)
  const carry = useRef<THREE.Mesh>(null)
  const scan = useRef<THREE.Mesh>(null)
  const amr = useRef<THREE.Group>(null)
  const select = useGame((s) => s.select)
  const dir = useRef(0)
  useFrame((st) => {
    const g = useGame.getState().game
    const w = g?.staff.find((x) => x.id === id)
    if (!g || !w || !root.current) return
    const hidden = w.state === 'off' || (w.state === 'sales' && (!w.move || g.time >= w.move.t1))
    root.current.visible = !hidden
    if (hidden) return
    const p = workerPos(w, frame.simTime)
    if (p.dir !== null) dir.current = p.dir
    root.current.position.set(p.x, 0, p.z)
    root.current.rotation.y = dir.current
    const ph = st.clock.elapsedTime * 10
    const busyAnim = !p.moving && w.state === 'busy'
    if (body.current) body.current.position.y = p.moving ? Math.abs(Math.sin(ph)) * 0.05 : busyAnim ? Math.sin(ph * 0.5) * 0.015 : 0
    if (legL.current && legR.current) {
      legL.current.rotation.x = p.moving ? Math.sin(ph) * 0.5 : 0
      legR.current.rotation.x = p.moving ? -Math.sin(ph) * 0.5 : 0
    }
    if (carry.current) carry.current.visible = w.carrying > 0 && !w.amr
    if (scan.current) scan.current.visible = w.scanner
    // ピッキングの運搬ロボット（AMR）：一緒にいる間は、横についてくる
    if (amr.current) amr.current.visible = !!w.amr && w.state === 'busy'
  })
  const robot = !!w0.robot
  return (
    <group
      ref={root}
      onClick={(e) => {
        e.stopPropagation()
        select({ kind: 'worker', id })
      }}
    >
      <mesh position={[0, 0.02, 0]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.28, 16]} />
        <meshBasicMaterial color="#000" transparent opacity={0.12} depthWrite={false} />
      </mesh>
      <group ref={amr} position={[0, 0, -0.7]} visible={false}>
        <AmrCart />
      </group>
      {robot ? (
        <group ref={body}>
          <RobotBody />
          <mesh ref={carry} position={[0, 1.0, 0.32]} castShadow>
            <boxGeometry args={[0.36, 0.28, 0.3]} />
            <meshStandardMaterial color={P.cardboard} />
          </mesh>
        </group>
      ) : (
      <>
      <mesh ref={legL} position={[-0.09, 0.42, 0]} castShadow>
        <boxGeometry args={[0.13, 0.5, 0.14]} />
        <meshStandardMaterial color={P.pants} />
      </mesh>
      <mesh ref={legR} position={[0.09, 0.42, 0]} castShadow>
        <boxGeometry args={[0.13, 0.5, 0.14]} />
        <meshStandardMaterial color={P.pants} />
      </mesh>
      <group ref={body}>
        <mesh position={[0, 0.88, 0]} castShadow>
          <capsuleGeometry args={[0.19, 0.38, 4, 10]} />
          <meshStandardMaterial color="#f8fafc" />
        </mesh>
        <mesh position={[0, 0.9, 0]} castShadow>
          <cylinderGeometry args={[0.215, 0.215, 0.36, 12]} />
          <meshStandardMaterial color={w0.color} roughness={0.7} />
        </mesh>
        <mesh position={[0, 1.38, 0]} castShadow>
          <sphereGeometry args={[0.17, 14, 12]} />
          <meshStandardMaterial color={P.skin} />
        </mesh>
        {w0.kind === 'founder' ? (
          <mesh position={[0, 1.47, 0]} castShadow>
            <sphereGeometry args={[0.185, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial color="#facc15" />
          </mesh>
        ) : (
          <mesh position={[0, 1.44, -0.02]}>
            <sphereGeometry args={[0.175, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.2]} />
            <meshStandardMaterial color={P.hair} />
          </mesh>
        )}
        <mesh ref={carry} position={[0, 0.98, 0.3]} castShadow>
          <boxGeometry args={[0.36, 0.28, 0.3]} />
          <meshStandardMaterial color={P.cardboard} />
        </mesh>
        <mesh ref={scan} position={[0.22, 0.95, 0.18]}>
          <boxGeometry args={[0.07, 0.04, 0.16]} />
          <meshStandardMaterial color="#111827" emissive="#ef4444" emissiveIntensity={0.6} />
        </mesh>
      </group>
      </>
      )}
    </group>
  )
}

/** 人型ロボット（ロボ太）：金属の胴・光る目・アンテナ・足は車輪 */
function RobotBody() {
  return (
    <>
      <mesh position={[0, 0.12, 0]} castShadow>
        <cylinderGeometry args={[0.24, 0.27, 0.2, 16]} />
        <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0.48, 0]} castShadow>
        <cylinderGeometry args={[0.07, 0.09, 0.5, 10]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0.92, 0]} castShadow>
        <boxGeometry args={[0.44, 0.5, 0.3]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.4} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.95, 0.155]}>
        <boxGeometry args={[0.2, 0.12, 0.01]} />
        <meshStandardMaterial color="#0ea5e9" emissive="#0ea5e9" emissiveIntensity={0.8} />
      </mesh>
      {[-0.27, 0.27].map((x) => (
        <mesh key={x} position={[x, 0.85, 0.05]} rotation-x={-0.6} castShadow>
          <boxGeometry args={[0.08, 0.38, 0.08]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.6} />
        </mesh>
      ))}
      <mesh position={[0, 1.35, 0]} castShadow>
        <boxGeometry args={[0.32, 0.26, 0.28]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.4} roughness={0.35} />
      </mesh>
      <mesh position={[0, 1.37, 0.145]}>
        <boxGeometry args={[0.24, 0.07, 0.01]} />
        <meshStandardMaterial color="#111827" emissive="#22d3ee" emissiveIntensity={1.2} />
      </mesh>
      <mesh position={[0, 1.57, 0]}>
        <cylinderGeometry args={[0.012, 0.012, 0.18, 6]} />
        <meshStandardMaterial color="#64748b" />
      </mesh>
      <mesh position={[0, 1.67, 0]}>
        <sphereGeometry args={[0.04, 8, 8]} />
        <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={1} />
      </mesh>
    </>
  )
}

/** ピッキングの運搬ロボット（AMR）：自走する台に柱とコンテナ 2 段、上にタブレット（取る物と数が出る） */
function AmrCart() {
  return (
    <>
      <mesh position={[0, 0.15, 0]} castShadow>
        <boxGeometry args={[0.55, 0.24, 0.65]} />
        <meshStandardMaterial color="#1e293b" metalness={0.3} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.28, 0]}>
        <boxGeometry args={[0.57, 0.03, 0.67]} />
        <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1} />
      </mesh>
      {[-0.22, 0.22].map((x) => (
        <mesh key={x} position={[x, 0.85, -0.25]} castShadow>
          <boxGeometry args={[0.04, 1.15, 0.04]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.5} />
        </mesh>
      ))}
      {[0.5, 0.95].map((y) => (
        <mesh key={y} position={[0, y, 0]} castShadow>
          <boxGeometry args={[0.46, 0.26, 0.5]} />
          <meshStandardMaterial color="#f97316" roughness={0.6} />
        </mesh>
      ))}
      <mesh position={[0, 1.45, -0.2]} rotation-x={-0.4}>
        <boxGeometry args={[0.3, 0.2, 0.03]} />
        <meshStandardMaterial color="#0f172a" emissive="#22c55e" emissiveIntensity={0.6} />
      </mesh>
      <mesh position={[0.22, 1.7, -0.25]}>
        <cylinderGeometry args={[0.015, 0.015, 0.5, 6]} />
        <meshStandardMaterial color="#94a3b8" />
      </mesh>
      <mesh position={[0.22, 1.98, -0.25]}>
        <sphereGeometry args={[0.07, 10, 10]} />
        <meshStandardMaterial color="#3b82f6" emissive="#3b82f6" emissiveIntensity={1.5} />
      </mesh>
    </>
  )
}

// ───────────── トラック ─────────────

function Trucks() {
  const ids = useGame((s) => s.game!.trucks.map((t) => t.id).join(','))
  return (
    <>
      {ids.split(',').filter(Boolean).map((id) => (
        <TruckMesh key={id} id={id} />
      ))}
    </>
  )
}

function TruckMesh({ id }: { id: string }) {
  const ref = useRef<THREE.Group>(null)
  const g0 = useGame.getState().game!
  const t0 = g0.trucks.find((x) => x.id === id)
  const size = t0?.size ?? (t0?.kind === 'inbound' ? '4t' : '2t')
  const big = size === '4t' || size === '10t'
  const color = t0?.carrier === 'hayate' ? '#0ea5e9' : t0?.carrier === 'koguma' ? '#f59e0b' : '#2563eb'
  const name = t0?.carrier === 'hayate' ? 'ハヤテ運輸' : t0?.carrier === 'koguma' ? 'こぐま便' : ''
  const sideTex = useMemo(() => (name ? labelTexture(name, color, 'rgba(255,255,255,0)', 64) : null), [name, color])
  const select = useGame((s) => s.select)
  useFrame(() => {
    const g = useGame.getState().game
    const t = g?.trucks.find((x) => x.id === id)
    if (!g || !t || !ref.current) return
    const p = truckPose(g, t, frame.simTime)
    ref.current.visible = p.visible
    ref.current.position.set(p.x, 0, p.z)
    ref.current.rotation.y = p.rot
  })
  const L = { 軽バン: 2.6, '2t': 3.6, '4t': 5.2, '10t': 7.4 }[size]
  const Wd = { 軽バン: 1.3, '2t': 1.6, '4t': 2.0, '10t': 2.3 }[size]
  const H = { 軽バン: 1.2, '2t': 1.7, '4t': 2.3, '10t': 2.6 }[size]
  return (
    <group
      ref={ref}
      visible={false}
      onClick={(e) => {
        e.stopPropagation()
        select({ kind: 'truck', id })
      }}
    >
      {/* 荷台（後ろ）と運転席（前）。前は +z 向き */}
      <mesh position={[0, H / 2 + 0.35, -0.4]} castShadow>
        <boxGeometry args={[Wd, H, L - 1.4]} />
        <meshStandardMaterial color={big ? '#f8fafc' : '#fffdf7'} roughness={0.6} />
      </mesh>
      <mesh position={[0, H * 0.72 + 0.35, -0.4]}>
        <boxGeometry args={[Wd + 0.02, 0.25, L - 1.42]} />
        <meshStandardMaterial color={color} />
      </mesh>
      {sideTex &&
        [-1, 1].map((sx) => (
          <mesh key={sx} position={[(sx * (Wd + 0.04)) / 2, H * 0.45 + 0.35, -0.4]} rotation-y={(sx * Math.PI) / 2}>
            <planeGeometry args={[Math.min(L - 1.6, (sideTex.image.width / sideTex.image.height) * 0.5), 0.5]} />
            <meshBasicMaterial map={sideTex} transparent />
          </mesh>
        ))}
      <mesh position={[0, 0.95, L / 2 - 0.55]} castShadow>
        <boxGeometry args={[Wd - 0.1, 1.3, 1.1]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      <mesh position={[0, 1.25, L / 2 + 0.01]}>
        <planeGeometry args={[Wd - 0.3, 0.45]} />
        <meshStandardMaterial color="#bfe3f5" roughness={0.2} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-L / 2 + 0.8, L / 2 - 0.6].map((wz) => (
          <mesh key={`${sx}${wz}`} position={[(sx * Wd) / 2, 0.32, wz]} rotation-z={Math.PI / 2} castShadow>
            <cylinderGeometry args={[0.32, 0.32, 0.22, 14]} />
            <meshStandardMaterial color="#1f2937" />
          </mesh>
        )),
      )}
    </group>
  )
}

// ───────────── 置く・選ぶ ─────────────

function Placement() {
  const placing = useGame((s) => s.placing)
  const game = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const setPlacing = useGame((s) => s.setPlacing)
  const say = useGame((s) => s.say)
  const [hover, setHover] = useState<string | null>(null)
  if (!placing) return null
  if (placing === 'cold') return <ColdPlacement />
  const spots = placing === 'rack' ? game.layout.rackSpots : game.layout.tableSpots
  return (
    <group>
      {spots
        .filter((sp) => !sp.used)
        .map((sp) => {
          const isRack = placing === 'rack'
          const size: [number, number, number] = isRack ? [RACK_DEPTH, RACK_H, RACK_LEN] : [1.4, 0.9, 0.75]
          return (
            <mesh
              key={sp.id}
              position={[sp.pos.x, size[1] / 2, sp.pos.z]}
              onPointerOver={(e) => {
                e.stopPropagation()
                setHover(sp.id)
                document.body.style.cursor = 'pointer'
              }}
              onPointerOut={() => {
                setHover(null)
                document.body.style.cursor = ''
              }}
              onClick={(e) => {
                e.stopPropagation()
                const r = command(isRack ? { type: 'placeRack', spotId: sp.id } : { type: 'placeTable', spotId: sp.id })
                if (r.ok) {
                  say(isRack ? 'ラックを置きました（15万円）' : '梱包台を置きました（10万円）')
                  if (!(window.event as MouseEvent | undefined)?.shiftKey) setPlacing(null)
                }
              }}
            >
              <boxGeometry args={size} />
              <meshStandardMaterial color={hover === sp.id ? '#22c55e' : '#60a5fa'} transparent opacity={hover === sp.id ? 0.7 : 0.35} />
            </mesh>
          )
        })}
    </group>
  )
}

/** 冷凍冷蔵庫を建てる場所を選ぶ：右へ 4 か所並んで空いている所の、左端を押す */
function ColdPlacement() {
  const game = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const setPlacing = useGame((s) => s.setPlacing)
  const say = useGame((s) => s.say)
  const [hover, setHover] = useState<string | null>(null)
  const n = config.equipment.cold.spots
  const starts = game.layout.rackSpots.filter((sp) => !sp.used && coldSpotsFor(game, n, sp.id))
  const lit = new Set(hover ? (coldSpotsFor(game, n, hover) ?? []).map((sp) => sp.id) : [])
  const free = game.layout.rackSpots.filter((sp) => !sp.used)
  return (
    <group>
      {free.map((sp) => {
        const ok = starts.includes(sp)
        const on = lit.has(sp.id)
        return (
          <mesh
            key={sp.id}
            position={[sp.pos.x, RACK_H / 2, sp.pos.z]}
            onPointerOver={(e) => {
              e.stopPropagation()
              if (!ok) return
              setHover(sp.id)
              document.body.style.cursor = 'pointer'
            }}
            onPointerOut={() => {
              setHover(null)
              document.body.style.cursor = ''
            }}
            onClick={(e) => {
              e.stopPropagation()
              if (!ok) return
              const r = command({ type: 'buildCold', spotId: sp.id })
              if (r.ok) {
                say('冷凍冷蔵庫を建てました')
                setPlacing(null)
              }
            }}
          >
            <boxGeometry args={[RACK_DEPTH, RACK_H, RACK_LEN]} />
            <meshStandardMaterial color={on ? (lit.size && [...lit].indexOf(sp.id) >= config.equipment.cold.chilled ? '#6366f1' : '#38bdf8') : ok ? '#93c5fd' : '#cbd5e1'} transparent opacity={on ? 0.75 : ok ? 0.4 : 0.15} />
          </mesh>
        )
      })}
    </group>
  )
}

/** 選んだ物の足元に光る輪 */
function Selected() {
  const sel = useGame((s) => s.selection)
  const ref = useRef<THREE.Mesh>(null)
  useFrame((st) => {
    const g = useGame.getState().game
    if (!g || !ref.current || !sel) return
    let p: { x: number; z: number } | null = null
    let r = 0.5
    if (sel.kind === 'worker') {
      const w = g.staff.find((x) => x.id === sel.id)
      if (w && w.state !== 'off') p = workerPos(w, frame.simTime)
    } else if (sel.kind === 'rack') {
      const rk = g.racks.find((x) => x.id === sel.id)
      if (rk) {
        p = rk.pos
        r = 2.8
      }
    } else if (sel.kind === 'table') {
      const t = g.tables.find((x) => x.id === sel.id)
      if (t) p = t.pos
      r = 0.9
    } else if (sel.kind === 'truck') {
      const t = g.trucks.find((x) => x.id === sel.id)
      if (t) {
        const ps = truckPose(g, t, frame.simTime)
        if (ps.visible) p = ps
        r = 3
      }
    } else if (sel.kind === 'office') {
      p = g.layout.office
      r = 2.4
    }
    ref.current.visible = !!p
    if (p) {
      ref.current.position.set(p.x, 0.04, p.z)
      ref.current.scale.setScalar(r * (1 + Math.sin(st.clock.elapsedTime * 4) * 0.04))
    }
  })
  if (!sel) return null
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[0.85, 1, 40]} />
      <meshBasicMaterial color="#facc15" transparent opacity={0.85} depthWrite={false} />
    </mesh>
  )
}

/**
 * 止めている時の吹き出しの位置（止めて中を見る）。3D の中に DOM を置くと、画面を閉じる時に外れなくなるので、
 * ここでは「画面のどこに出すか」だけを計算し、吹き出しは普通の画面の層（ui/SceneTags）が描く。
 */
function TagProjector() {
  const v = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ camera, size }) => {
    const st = useGame.getState()
    const g = st.game
    if (!g || st.speed !== 0 || st.viewer.kind !== 'owner') {
      if (tagStore.getState().pos.length) tagStore.setState({ pos: [] })
      return
    }
    const out: { id: string; kind: 'worker' | 'truck'; x: number; y: number }[] = []
    const put = (id: string, kind: 'worker' | 'truck', x: number, y: number, z: number) => {
      v.set(x, y, z).project(camera)
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) return
      out.push({ id, kind, x: Math.round(((v.x + 1) / 2) * size.width), y: Math.round(((1 - v.y) / 2) * size.height) })
    }
    for (const w of g.staff) {
      if (w.firedT !== null || w.state === 'off' || (w.state === 'sales' && (!w.move || g.time >= w.move.t1))) continue
      const p = workerPos(w, frame.simTime)
      put(w.id, 'worker', p.x, 2.0, p.z)
    }
    for (const t of g.trucks) {
      if (g.time < t.arriveT || g.time > t.leaveT) continue
      const p = truckPose(g, t, frame.simTime)
      if (p.visible) put(t.id, 'truck', p.x, 3.3, p.z)
    }
    const prev = tagStore.getState().pos
    const same = prev.length === out.length && prev.every((p, i) => p.id === out[i].id && Math.abs(p.x - out[i].x) < 1 && Math.abs(p.y - out[i].y) < 1)
    if (!same) tagStore.setState({ pos: out })
  })
  return null
}
