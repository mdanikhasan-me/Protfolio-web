import { BufferAttribute, BufferGeometry, type TypedArray } from 'three';

export const IDENTITY_GLB_URL = '/media/identity/reference-a-desktop.glb?v=20260731-restored-broad-02';
export const CARD_SCREEN_GLB_URL = '/media/identity/thumbnail-screen.glb?v=20261207-01';

type GlbAccessor = {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  normalized?: boolean;
  type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4';
};

type GlbDocument = {
  accessors: GlbAccessor[];
  bufferViews: Array<{ byteLength: number; byteOffset?: number; byteStride?: number }>;
  meshes: Array<{
    primitives: Array<{
      attributes: { POSITION: number; NORMAL: number; TEXCOORD_0: number };
      indices: number;
    }>;
  }>;
};

const GLB_MAGIC = 0x46546c67;
const GLB_JSON_CHUNK = 0x4e4f534a;
const GLB_BINARY_CHUNK = 0x004e4942;
const GLB_COMPONENT_BYTES: Record<number, number> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};
const GLB_ITEM_SIZES: Record<GlbAccessor['type'], number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
};

const cachedBuffers = new Map<string, Promise<ArrayBuffer>>();

function fetchGlbBuffer(url: string): Promise<ArrayBuffer> {
  let pending = cachedBuffers.get(url);
  if (!pending) {
    pending = fetch(url).then((response) => {
      if (!response.ok) {
        cachedBuffers.delete(url);
        throw new Error(`Unable to load GLB ${url} (${response.status})`);
      }
      return response.arrayBuffer();
    });
    cachedBuffers.set(url, pending);
  }
  return pending;
}

function createGlbAttribute(
  doc: GlbDocument,
  source: ArrayBuffer,
  binaryOffset: number,
  accessorIndex: number,
): BufferAttribute {
  const accessor = doc.accessors[accessorIndex];
  if (!accessor) throw new Error(`Missing GLB accessor ${accessorIndex}`);
  const bufferView = doc.bufferViews[accessor.bufferView];
  if (!bufferView) throw new Error(`Missing GLB buffer view ${accessor.bufferView}`);
  const itemSize = GLB_ITEM_SIZES[accessor.type];
  const componentBytes = GLB_COMPONENT_BYTES[accessor.componentType];
  if (!itemSize || !componentBytes) {
    throw new Error(`Unsupported GLB accessor ${accessor.type}/${accessor.componentType}`);
  }
  if (bufferView.byteStride && bufferView.byteStride !== componentBytes * itemSize) {
    throw new Error('Interleaved GLB identity buffers are not supported');
  }

  const byteOffset = binaryOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const length = accessor.count * itemSize;
  let array: TypedArray;
  switch (accessor.componentType) {
    case 5120:
      array = new Int8Array(source.slice(byteOffset, byteOffset + length));
      break;
    case 5121:
      array = new Uint8Array(source.slice(byteOffset, byteOffset + length));
      break;
    case 5122:
      array = new Int16Array(source.slice(byteOffset, byteOffset + length * 2));
      break;
    case 5123:
      array = new Uint16Array(source.slice(byteOffset, byteOffset + length * 2));
      break;
    case 5125:
      array = new Uint32Array(source.slice(byteOffset, byteOffset + length * 4));
      break;
    case 5126:
      array = new Float32Array(source.slice(byteOffset, byteOffset + length * 4));
      break;
    default:
      throw new Error(`Unsupported GLB component type ${accessor.componentType}`);
  }
  return new BufferAttribute(array, itemSize, Boolean(accessor.normalized));
}

async function loadGlbGeometry(url: string): Promise<BufferGeometry> {
  const source = await fetchGlbBuffer(url);
  const header = new DataView(source);
  if (
    source.byteLength < 20 ||
    header.getUint32(0, true) !== GLB_MAGIC ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) > source.byteLength
  ) {
    throw new Error('Invalid GLB header');
  }

  let doc: GlbDocument | null = null;
  let binaryOffset = -1;
  let cursor = 12;
  const declaredLength = header.getUint32(8, true);
  while (cursor + 8 <= declaredLength) {
    const chunkLength = header.getUint32(cursor, true);
    const chunkType = header.getUint32(cursor + 4, true);
    const chunkOffset = cursor + 8;
    const chunkEnd = chunkOffset + chunkLength;
    if (chunkEnd > declaredLength) throw new Error('Invalid GLB chunk');
    if (chunkType === GLB_JSON_CHUNK) {
      const json = new TextDecoder().decode(new Uint8Array(source, chunkOffset, chunkLength));
      doc = JSON.parse(json.replace(/\0+$/, '')) as GlbDocument;
    } else if (chunkType === GLB_BINARY_CHUNK) {
      binaryOffset = chunkOffset;
    }
    cursor = chunkEnd;
  }

  const primitive = doc?.meshes?.[0]?.primitives?.[0];
  if (!doc || !primitive || binaryOffset < 0) {
    throw new Error('GLB is missing mesh buffers');
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', createGlbAttribute(doc, source, binaryOffset, primitive.attributes.POSITION));
  geometry.setAttribute('normal', createGlbAttribute(doc, source, binaryOffset, primitive.attributes.NORMAL));
  geometry.setAttribute('uv', createGlbAttribute(doc, source, binaryOffset, primitive.attributes.TEXCOORD_0));
  geometry.setIndex(createGlbAttribute(doc, source, binaryOffset, primitive.indices));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Single-fetch binary glTF 2.0 loader for the protected ANIK identity sculpture. */
export function loadIdentityGeometry(): Promise<BufferGeometry> {
  return loadGlbGeometry(IDENTITY_GLB_URL);
}

/** Single-fetch binary glTF 2.0 loader for the beveled 16:9 gallery glass screen mesh. */
export function loadCardScreenGeometry(): Promise<BufferGeometry> {
  return loadGlbGeometry(CARD_SCREEN_GLB_URL);
}
