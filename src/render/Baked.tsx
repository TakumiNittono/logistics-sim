/**
 * 動かない物をまとめて描く（ADR-0051）。中の部品を、同じ見た目の材質ごとに 1 つの形に合体させ、元の部品は隠す。
 * 木・壁・机などを 1 つずつ描くと 1 枚に 600 回以上の描画命令になり、カクつく。
 * 隠した部品も、クリックの当たり判定には残る（three.js の当たり判定は「見える・見えない」を見ない）。
 * 動く部品・絵を貼った部品は userData.live か map があるので、合体させない。
 */
import { useLayoutEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export function Baked({ k, children }: { k: string; children: React.ReactNode }) {
  const src = useRef<THREE.Group>(null)
  const out = useRef<THREE.Group>(null)
  const invalidate = useThree((s) => s.invalidate)
  useLayoutEffect(() => {
    const from = src.current
    const to = out.current
    if (!from || !to) return
    from.updateWorldMatrix(true, true)
    const groups = new Map<string, { mat: THREE.MeshStandardMaterial; cast: boolean; recv: boolean; geos: THREE.BufferGeometry[] }>()
    const hidden: THREE.Mesh[] = []
    from.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || m.userData.live || m.parent?.userData.live) return
      const mat = m.material as THREE.MeshStandardMaterial
      if (!mat.isMeshStandardMaterial || mat.map || mat.transparent) return
      const key = [mat.color.getHex(), mat.roughness, mat.metalness, mat.flatShading, mat.emissive.getHex(), mat.emissiveIntensity, m.castShadow, m.receiveShadow].join()
      const g = groups.get(key) ?? groups.set(key, { mat, cast: m.castShadow, recv: m.receiveShadow, geos: [] }).get(key)!
      const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
      geo.deleteAttribute('uv')
      geo.applyMatrix4(m.matrixWorld)
      g.geos.push(geo)
      hidden.push(m)
    })
    const made: THREE.Mesh[] = []
    for (const g of groups.values()) {
      const geo = mergeGeometries(g.geos)
      g.geos.forEach((x) => x.dispose())
      const mesh = new THREE.Mesh(geo, g.mat)
      mesh.castShadow = g.cast
      mesh.receiveShadow = g.recv
      mesh.raycast = () => undefined
      to.add(mesh)
      made.push(mesh)
    }
    for (const m of hidden) m.visible = false
    invalidate()
    return () => {
      for (const m of made) {
        to.remove(m)
        m.geometry.dispose()
      }
      for (const m of hidden) m.visible = true
    }
  }, [k, invalidate])
  return (
    <>
      <group ref={src}>{children}</group>
      <group ref={out} />
    </>
  )
}
