import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface LoadedGLB {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export class AssetLoader {
  private gltfLoader = new GLTFLoader();
  private ktx2Loader: KTX2Loader | null = null;
  private rgbeLoader = new RGBELoader();
  private texLoader = new THREE.TextureLoader();

  private glbCache = new Map<string, Promise<LoadedGLB>>();
  private hdrCache = new Map<string, Promise<THREE.Texture>>();
  private texCache = new Map<string, THREE.Texture>();

  constructor(renderer?: THREE.WebGLRenderer) {
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    if (renderer) {
      this.initDecoders(renderer);
    }
  }

  public initDecoders(renderer: THREE.WebGLRenderer) {
    if (this.ktx2Loader) return;
    this.ktx2Loader = new KTX2Loader();
    this.ktx2Loader.setTranscoderPath('./basis/');
    this.ktx2Loader.detectSupport(renderer);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
  }

  public loadGLB(url: string): Promise<LoadedGLB> {
    if (!this.glbCache.has(url)) {
      const p = new Promise<LoadedGLB>((resolve, reject) => {
        this.gltfLoader.load(
          url,
          (gltf) => {
            const baseDir = url.slice(0, url.lastIndexOf('/') + 1);

            gltf.scene.traverse((obj) => {
              if (obj.name === 'body_low') {
                obj.visible = false;
                return;
              }
              if ((obj as THREE.Mesh).isMesh) {
                const m = obj as THREE.Mesh;
                m.castShadow = true;
                m.receiveShadow = true;

                // Santa Village Meshy GLBs declare their sibling JPG texture in userData.texture
                const extTex =
                  (m.userData?.texture as string | undefined) ||
                  (m.parent?.userData?.texture as string | undefined);

                if (extTex) {
                  const texUrl = baseDir + extTex;
                  let map = this.texCache.get(texUrl);
                  if (!map) {
                    map = this.texLoader.load(texUrl);
                    map.flipY = false;
                    map.colorSpace = THREE.SRGBColorSpace;
                    map.anisotropy = 4;
                    this.texCache.set(texUrl, map);
                  }
                  m.material = new THREE.MeshStandardMaterial({
                    map,
                    roughness: 0.62,
                    metalness: 0.06,
                    envMapIntensity: 0.65
                  });
                  return;
                }

                const hasVertexColor = Boolean(m.geometry?.attributes?.color);
                const mats = Array.isArray(m.material) ? m.material : [m.material];
                const patched = mats.map((mat) => {
                  if (!mat) return mat;
                  if (hasVertexColor && !(mat as THREE.MeshStandardMaterial).map) {
                    return new THREE.MeshStandardMaterial({
                      color: 0xffffff,
                      vertexColors: true,
                      roughness: 0.52,
                      metalness: 0.08,
                      envMapIntensity: 0.65
                    });
                  }
                  if ('envMapIntensity' in mat) {
                    (mat as THREE.MeshStandardMaterial).envMapIntensity = 0.75;
                  }
                  return mat;
                });
                m.material = Array.isArray(m.material) ? patched : patched[0];
              }
            });
            resolve({ scene: gltf.scene, animations: gltf.animations || [] });
          },
          undefined,
          (err) => {
            console.warn('GLB load failed:', url, err);
            reject(err);
          }
        );
      });
      this.glbCache.set(url, p);
    }
    return this.glbCache.get(url)!;
  }

  /**
   * Clone a cached GLB, normalize its bottom to Y=0, and scale it to targetHeight meters.
   */
  public async spawnNormalizedGLB(
    url: string,
    targetHeight: number,
    rotateY = 0
  ): Promise<{ root: THREE.Group; animations: THREE.AnimationClip[] }> {
    const loaded = await this.loadGLB(url);
    const cloned = cloneSkinned(loaded.scene) as THREE.Group;
    cloned.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(cloned);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const h = Math.max(size.y, 0.001);
    const scale = targetHeight / h;

    const wrapper = new THREE.Group();
    cloned.scale.setScalar(scale);
    cloned.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    cloned.rotation.y = rotateY;
    wrapper.add(cloned);
    return { root: wrapper, animations: loaded.animations };
  }

  public loadHDR(url: string, renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
    if (!this.hdrCache.has(url)) {
      const p = new Promise<THREE.Texture>((resolve, reject) => {
        this.rgbeLoader.load(
          url,
          (tex) => {
            const pmrem = new THREE.PMREMGenerator(renderer);
            pmrem.compileEquirectangularShader();
            const envRT = pmrem.fromEquirectangular(tex);
            tex.dispose();
            pmrem.dispose();
            resolve(envRT.texture);
          },
          undefined,
          (err) => {
            console.warn('HDR load failed:', url, err);
            reject(err);
          }
        );
      });
      this.hdrCache.set(url, p);
    }
    return this.hdrCache.get(url)!;
  }

  public loadTiledTexture(url: string, repeatX: number, repeatY: number, isColor = true): THREE.Texture {
    const key = `${url}_${repeatX}_${repeatY}_${isColor}`;
    if (this.texCache.has(key)) return this.texCache.get(key)!;
    const tex = this.texLoader.load(url);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 4;
    this.texCache.set(key, tex);
    return tex;
  }

  public makePBRMaterial(
    baseName: 'asphalt' | 'concrete' | 'paving' | 'grass' | 'wood_deck',
    repeatX: number,
    repeatY: number,
    tint = 0xffffff
  ): THREE.MeshStandardMaterial {
    const map = this.loadTiledTexture(`./assets/tex/${baseName}_diff.jpg`, repeatX, repeatY, true);
    const normalMap = this.loadTiledTexture(`./assets/tex/${baseName}_nor.jpg`, repeatX, repeatY, false);
    const roughnessMap = this.loadTiledTexture(`./assets/tex/${baseName}_rough.jpg`, repeatX, repeatY, false);
    return new THREE.MeshStandardMaterial({
      color: tint,
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap,
      roughness: 0.9,
      metalness: 0.05
    });
  }
}
