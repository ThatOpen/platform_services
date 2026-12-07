/**
 * 🔴 FAMILIES FROM A FILE'S OWN SHAPES (Antonio, 21-10: «comparar el brep o la mesh y que sea igual… y no hacerlo a lo
 * bruto, sino definiendo familias»). What a target cannot build natively from records is built as a family per SHAPE:
 * its geometry in the element's own frame, once, and an instance per element placed where the file has it. Two chairs
 * of one type share their geometry in the file and differ by their placement, so they become two instances of one
 * family, as somebody modelling them would have made them.
 *
 * The frame: the placement of the element's first piece, turned only about Z (what a family instance can be). One
 * tilted or mirrored is placed unturned with its turn baked into a family of its own, so the shape is exact anyway.
 */
import type { SourceShapes } from '../recipes';

export const FEET = 1 / 0.3048;

/** The class of an IFC element → the category (the modelling tool's built-in category name) its family is made in. */
export const SHAPE_CATEGORY: Readonly<Record<string, string>> = {
  IFCDOOR: 'OST_Doors',
  IFCWINDOW: 'OST_Windows',
  IFCFURNITURE: 'OST_Furniture',
  IFCFURNISHINGELEMENT: 'OST_Furniture',
  IFCSYSTEMFURNITUREELEMENT: 'OST_FurnitureSystems',
  IFCLIGHTFIXTURE: 'OST_LightingFixtures',
  IFCSANITARYTERMINAL: 'OST_PlumbingFixtures',
  IFCFLOWTERMINAL: 'OST_PlumbingFixtures',
  IFCCOLUMN: 'OST_Columns',
  // (A beam is structural framing, as the modelling tool holds it: rac_advanced's 38 came in as generic models, 12-11.)
  IFCBEAM: 'OST_StructuralFraming',
  IFCFOOTING: 'OST_StructuralFoundation',
  IFCGEOGRAPHICELEMENT: 'OST_Site',
  IFCELECTRICAPPLIANCE: 'OST_ElectricalEquipment',
  IFCELECTRICDISTRIBUTIONBOARD: 'OST_ElectricalEquipment',
  IFCUNITARYEQUIPMENT: 'OST_MechanicalEquipment',
};
const GENERIC = 'OST_GenericModel';

/**
 * 🔴 THE THE MODELLING TOOL CATEGORY AN ELEMENT'S NAME STARTS WITH (Antonio 13-11, «que TODO sean entidades nativas lo más cercanas
 * posibles al IFC original»; school_str: 175 piles and pile caps, 22 truss chords and 2 stiffeners came in as generic
 * models): an IFC exported from the modelling tool with «Category : Family : Type» names says the category itself. Only the ones a
 * loadable family can be (a railing, a stair, rebar cannot), in the languages the modelling tool exports.
 */
const CATEGORY_OF_LABEL: Readonly<Record<string, string>> = {
  'structural foundations': 'OST_StructuralFoundation', 'cimentación estructural': 'OST_StructuralFoundation', 'tragwerksfundamente': 'OST_StructuralFoundation', 'fondations': 'OST_StructuralFoundation',
  'structural framing': 'OST_StructuralFraming', 'armazón estructural': 'OST_StructuralFraming', 'tragwerk': 'OST_StructuralFraming', 'ossature': 'OST_StructuralFraming',
  'structural columns': 'OST_StructuralColumns', 'pilares estructurales': 'OST_StructuralColumns', 'tragwerksstützen': 'OST_StructuralColumns', 'poteaux porteurs': 'OST_StructuralColumns',
  'structural stiffeners': 'OST_StructuralStiffener', 'rigidizadores estructurales': 'OST_StructuralStiffener',
  'columns': 'OST_Columns', 'pilares': 'OST_Columns', 'stützen': 'OST_Columns', 'poteaux': 'OST_Columns',
  'furniture': 'OST_Furniture', 'mobiliario': 'OST_Furniture', 'möbel': 'OST_Furniture', 'mobilier': 'OST_Furniture',
  'casework': 'OST_Casework', 'mueble de obra': 'OST_Casework', 'mobiliario fijo': 'OST_Casework',
  'plumbing fixtures': 'OST_PlumbingFixtures', 'aparatos sanitarios': 'OST_PlumbingFixtures', 'sanitärinstallationen': 'OST_PlumbingFixtures',
  'lighting fixtures': 'OST_LightingFixtures', 'luminarias': 'OST_LightingFixtures', 'leuchten': 'OST_LightingFixtures',
  'specialty equipment': 'OST_SpecialityEquipment', 'equipos especializados': 'OST_SpecialityEquipment',
  'mechanical equipment': 'OST_MechanicalEquipment', 'equipos mecánicos': 'OST_MechanicalEquipment',
  'electrical equipment': 'OST_ElectricalEquipment', 'equipos eléctricos': 'OST_ElectricalEquipment',
  'electrical fixtures': 'OST_ElectricalFixtures', 'aparatos eléctricos': 'OST_ElectricalFixtures',
  'planting': 'OST_Planting', 'vegetación': 'OST_Planting', 'entourage': 'OST_Entourage', 'site': 'OST_Site', 'emplazamiento': 'OST_Site',
  'parking': 'OST_Parking', 'aparcamiento': 'OST_Parking', 'doors': 'OST_Doors', 'puertas': 'OST_Doors', 'windows': 'OST_Windows', 'ventanas': 'OST_Windows',
  'generic models': 'OST_GenericModel', 'modelos genéricos': 'OST_GenericModel',
};
/** The loadable-family category a «Category : Family : Type» name says, or none. */
export const categoryOfName = (name: string | null | undefined): string | undefined => {
  if (!name || !/\s:\s/.test(name)) return undefined;
  return CATEGORY_OF_LABEL[name.split(':')[0].trim().toLowerCase()];
};
/**
 * 🔴 THE CATEGORY ITS CLASSIFICATION SAYS, for one its class leaves a generic model (13-11: Snowdon's 1068 proxies, refrigerators,
 * cabinets, plants, lamps, all generic models; the modelling tool writes each element's Uniformat assembly code, and that code says what it is):
 * by its longest Uniformat prefix, as the modelling tool's own assembly codes sort its categories.
 */
const CATEGORY_OF_UNIFORMAT: readonly (readonly [string, string])[] = [
  ['G2050', 'OST_Planting'],
  ['C10302', 'OST_SpecialityEquipment'], ['C10304', 'OST_Casework'],
  ['E2010', 'OST_Casework'], ['E2020', 'OST_Furniture'],
  ['E10', 'OST_SpecialityEquipment'], ['D1010', 'OST_SpecialityEquipment'],
  ['D2010', 'OST_PlumbingFixtures'],
  ['D30', 'OST_MechanicalEquipment'],
  ['D5010', 'OST_ElectricalEquipment'], ['D5020', 'OST_LightingFixtures'],
];
export const categoryOfUniformat = (code: string | null | undefined): string | undefined => {
  if (!code) return undefined;
  const c = code.trim().toUpperCase();
  return CATEGORY_OF_UNIFORMAT.filter(([prefix]) => c.startsWith(prefix)).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
};
/** Whether a name starts with a the modelling tool category label («Structural Foundations : M_Pile : 500mm»). */
export const startsWithACategory = (name: string | null | undefined): boolean => categoryOfName(name) !== undefined || /^(walls|muros|floors|suelos|roofs|cubiertas|stairs|escaleras|railings|barandillas|structural rebar|armadura estructural|ceilings|techos|curtain panels|paneles de muro cortina|curtain wall mullions|montantes de muro cortina)\s*:/i.test(name ?? '');

/** What is never a family: spaces, openings, annotations, the site (a terrain, not a thing). */
const NOT_A_THING = new Set(['IFCSPACE', 'IFCOPENINGELEMENT', 'IFCSITE', 'IFCANNOTATION', 'IFCGRID', 'IFCVIRTUALELEMENT', 'IFCBUILDING', 'IFCBUILDINGSTOREY']);

export interface ShapedInstance {
  key: string;
  attrs: Record<string, string>;
  /** Where the family's origin goes, metres, in the file's frame. */
  at: [number, number, number];
  rotationDeg: number;
  host?: string;
}

const round = (n: number, step: number) => Math.round(n / step) * step;

/** Column-major 4x4 → its linear part's columns and translation. */
const parts = (m: number[]) => ({
  x: [m[0], m[1], m[2]],
  y: [m[4], m[5], m[6]],
  z: [m[8], m[9], m[10]],
  t: [m[12], m[13], m[14]] as [number, number, number],
});
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: number[]) => Math.sqrt(dot(a, a));
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The family instances for every element of `shapes` that nothing in `written` (source keys of what other steps
 * build: `<file>:<gid>:<kind>`) builds, and that is not part of something written (a curtain wall's mullions).
 */
export function familiesFromShapes(shapes: SourceShapes, written: ReadonlySet<string>, fileId: string, alsoParts?: ReadonlySet<string>): ShapedInstance[] {
  const writtenGids = new Set<string>();
  const keyOfGid = new Map<string, string>();
  for (const key of written) {
    const [, gid, kind] = key.split(':');
    if (!gid) continue;
    // 🔴 NOT A LEVEL'S KEY: a level's key carries the gid of some element on it (`local:<gid>:datum`), and Savoyvilla's
    // ribbon windows were hosted in a level, unhosted, their wall uncut (r39, 24-10: 7.3 m³ for 6.3).
    if (/^datum/.test(kind ?? '')) continue;
    writtenGids.add(gid);
    // A host is the change that made the element: its first key (a wall's run).
    if (!keyOfGid.has(gid)) keyOfGid.set(gid, key);
  }

  const familyOfShape = new Map<string, { family: string; type: string; first: boolean; key: string }>();
  const namesTaken = new Map<string, number>();
  const out: ShapedInstance[] = [];
  for (const el of shapes.elements.values()) {
    if (writtenGids.has(el.gid) || NOT_A_THING.has(el.ifcClass.toUpperCase())) continue;
    // A part of something written is that thing's (a curtain wall's mullions and panels), except a door or window
    // in it: the modelling tool's curtain wall takes no door from the file, so it is made as the door it is (racbasic: 5 doors of
    // curtain walls missing, 21-10).
    // (And a curtain wall's panel that is no plain sheet, its cell left empty: `alsoParts`, see `shapedPanelsOf`.)
    if (el.parent && writtenGids.has(el.parent) && !/^IFC(DOOR|WINDOW)$/i.test(el.ifcClass) && !alsoParts?.has(el.gid)) continue;
    if (el.pieces.length === 0) continue;
    // A column its file calls structural is a structural column: an architectural one is merged into the walls it stands
    // in (Savoyvilla's «结构柱» pilotis: 27 of 39 lost their part inside the walls, 23-10).
    // (Or bears load, as the file says: racbasic's L-angles, made architectural, joined to the roof and cut 30 cm short.)
    const structural = /^IFCCOLUMN$/i.test(el.ifcClass) && (el.loadBearing || /structural|estructural|结构柱|tragend|tragwerk/i.test(`${el.typeName ?? ''} ${el.objectType ?? ''} ${el.name ?? ''}`));
    const said = categoryOfName(el.name) ?? categoryOfName(el.objectType);
    const byClass = (said && said !== GENERIC ? said : undefined) ?? SHAPE_CATEGORY[el.ifcClass.toUpperCase()] ?? GENERIC;
    const category = structural ? 'OST_StructuralColumns' : byClass === GENERIC ? categoryOfUniformat(el.classification) ?? GENERIC : byClass;

    // The frame: the first piece's placement, if it is upright and unmirrored only its turn about Z.
    const first = parts(el.pieces[0].matrix);
    const sx = len(first.x), sy = len(first.y), sz = len(first.z);
    const z = first.z.map((v) => v / (sz || 1));
    const upright = Math.abs(z[2] - 1) < 1e-6 && dot(cross(first.x, first.y), first.z) > 0 && Math.abs(sx - sy) < 1e-6 && Math.abs(sx - sz) < 1e-6;
    // 🔴 ANY LOCAL AXIS UP OR DOWN IS UPRIGHT ENOUGH (metal.ifc, 23-10: 10544 of 13117 placements lie on their side, as a
    // steel exporter writes them, and every bolt was a family of its own, 811): the frame's turn is that of its first
    // local axis lying flat, the same rule for every element placed the same way, so equal shapes still share a family.
    const rigid = dot(cross(first.x, first.y), first.z) > 0 && Math.abs(sx - sy) < 1e-6 && Math.abs(sx - sz) < 1e-6;
    const axes = [first.x, first.y, first.z].map((a) => a.map((v) => v / (sx || 1)));
    const flat = rigid && !upright && axes.some((a) => Math.abs(Math.abs(a[2]) - 1) < 1e-6) ? axes.find((a) => Math.abs(a[2]) < 1e-6) : undefined;
    const angle = upright ? Math.atan2(first.x[1], first.x[0]) : flat ? Math.atan2(flat[1], flat[0]) : 0;
    const c = Math.cos(-angle), sn = Math.sin(-angle);
    const at = [first.t[0], first.t[1], first.t[2]];
    // 🔴 A COLUMN'S BODY AT ITS OWN HEIGHT: the modelling tool holds a column family's free-form body at the project's zero
    // whatever its base, offsets, point or a move say (measured 21-10: racbasic's L column 3 m low, its concrete one
    // 2.9 m, nothing moved them). So the family's frame is at zero height and the body where the file has it.
    // (Superseded: a column is now made as a free family, `ColumnFree`, which stands where it is put; its frame is
    // its own and its shape is shared by every column like it.)
    const freeColumn = /COLUMN/i.test(category);
    // World → the family's frame: unshift, unturn.
    const toFamily = (p: number[]) => {
      const dx = p[0] - at[0], dy = p[1] - at[1];
      return [c * dx - sn * dy, sn * dx + c * dy, p[2] - at[2]];
    };

    // The shape in that frame, and its key: the geometries and each piece's placement relative to the frame.
    // One solid per piece: a body the modelling tool closes on its own, where all of them in one set of faces may not close.
    const pieces: { v: number[]; t: number[] }[] = [];
    const keyParts: string[] = [category];
    for (const piece of el.pieces) {
      const g = shapes.geometries.get(piece.geometry);
      if (!g) continue;
      const m = piece.matrix;
      const verts: number[] = [];
      for (let i = 0; i < g.verts.length; i += 3) {
        const x = g.verts[i], y = g.verts[i + 1], zz = g.verts[i + 2];
        const w = [m[0] * x + m[4] * y + m[8] * zz + m[12], m[1] * x + m[5] * y + m[9] * zz + m[13], m[2] * x + m[6] * y + m[10] * zz + m[14]];
        const f = toFamily(w);
        verts.push(round(f[0] * FEET, 1e-5), round(f[1] * FEET, 1e-5), round(f[2] * FEET, 1e-5));
      }
      // A mirroring placement turns the faces inside out: their order is put back.
      const mirrored = dot(cross([m[0], m[1], m[2]], [m[4], m[5], m[6]]), [m[8], m[9], m[10]]) < 0;
      const tris: number[] = [];
      for (let i = 0; i + 2 < g.tris.length; i += 3)
        mirrored ? tris.push(g.tris[i], g.tris[i + 2], g.tris[i + 1]) : tris.push(g.tris[i], g.tris[i + 1], g.tris[i + 2]);
      if (tris.length) pieces.push({ v: verts, t: tris });
      // The piece relative to the frame, rounded: equal for two placements of one type.
      const o = toFamily([m[12], m[13], m[14]]);
      const relX = [c * m[0] - sn * m[1], sn * m[0] + c * m[1], m[2]];
      const relY = [c * m[4] - sn * m[5], sn * m[4] + c * m[5], m[6]];
      // (And its Z axis: a placement scaled or mirrored along Z alone is another shape — the Conference Center's 82
      // eccentric transitions, one map scaled per size, were 14 families each of one size, 24-10.)
      const relZ = [c * m[8] - sn * m[9], sn * m[8] + c * m[9], m[10]];
      keyParts.push(`${piece.geometry}@${[...o, ...relX, ...relY, ...relZ].map((v) => round(v, 1e-4).toFixed(4)).join(',')}`);
    }
    if (pieces.length === 0) continue;
    // 🔴 A PRISM IS A PROFILE AND A LENGTH (a beam, a mullion, a member, a panel): one family per profile with its
    // length a parameter, as a person makes a framing family, not one family per piece (rac_advanced made 113
    // families of one 50 x 150 mullion, one per length; 21-10).
    const prism = !el.host && pieces.length === 1 ? prismOf(pieces[0]) : null;
    if (prism) {
      // 🔴 ONE FAMILY PER PROFILE, HOWEVER IT IS TURNED (metal.ifc, 23-10: 1388 prism families of 663 profiles; one round
      // bar in 27 families): the profile centred, turned to its canonical way (vertical prisms: any turn about Z; lying
      // ones: as it is or end for end), and the instance moved and turned to put it back.
      const canon = canonicalPrism(prism);
      const profileKey = canon.key;
      const pkey = `prism|${category}|${canon.axis}|${profileKey}`;
      let pf = familyOfShape.get(pkey);
      if (!pf) {
        const label = clean(el.typeName ?? el.objectType ?? el.name ?? el.ifcClass);
        const n = (namesTaken.get(label.toLowerCase()) ?? 0) + 1;
        namesTaken.set(label.toLowerCase(), n);
        const name = n === 1 ? label : `${label} (${n})`;
        pf = { family: name, type: name, first: true, key: hash(pkey) };
        familyOfShape.set(pkey, pf);
      }
      const pattrs: Record<string, string> = { ShapeCategory: category, Family: pf.family, Type: pf.type, ShapeKey: pf.key, PrismLength: String(round(prism.length, 1e-5)), ...(freeColumn ? { ColumnFree: '1' } : {}) };
      if (pf.first) { pattrs.Prism = JSON.stringify({ axis: canon.axis, loops: canon.loops }); pf.first = false; }
      // The extrusion starts at the family's origin: the instance goes where the prism starts.
      const off = [0, 0, 0];
      off[prism.axis] = (canon.flipped ? prism.from + prism.length : prism.from) / FEET;
      // Where the profile's centre went, in the family's frame (feet → m).
      const u = (prism.axis + 1) % 3, w = (prism.axis + 2) % 3;
      off[u] += canon.centre[0] / FEET;
      off[w] += canon.centre[1] / FEET;
      const cw = Math.cos(angle), sw = Math.sin(angle);
      const start: [number, number, number] = [at[0] + cw * off[0] - sw * off[1], at[1] + sw * off[0] + cw * off[1], at[2] + off[2]];
      out.push({ key: `${fileId}:${el.gid}:shape`, attrs: pattrs, at: start, rotationDeg: ((angle + canon.turn) * 180) / Math.PI });
      continue;
    }
    // THE SAME SHAPE, WHEREVER IT CAME FROM. A file may write each element its own copy of a geometry (the modelling tool's
    // IFC export does, for piles of one type), so geometries' ids alone made one family per pile. The key is the
    // shape itself in the family's frame (to the millimetre), so equal shapes share a family however they were written.
    const shapeKey = `${category}|${pieces
      .map((p) => `${p.v.map((n) => Math.round((n * 304.8) / 2)).join(',')}/${p.t.join(',')}`)
      .join('|')}`;
    // And first the file's own sharing: the same geometries placed the same way relative to the frame (a type's
    // windows), which rounding cannot split.
    const idsKey = keyParts.join('|');

    let family = familyOfShape.get(idsKey) ?? familyOfShape.get(shapeKey);
    if (family) {
      familyOfShape.set(idsKey, family);
      familyOfShape.set(shapeKey, family);
    }
    if (!family) {
      const label = clean(el.typeName ?? el.objectType ?? el.name ?? el.ifcClass);
      const n = (namesTaken.get(label.toLowerCase()) ?? 0) + 1;
      namesTaken.set(label.toLowerCase(), n);
      const name = n === 1 ? label : `${label} (${n})`;
      family = { family: name, type: name, first: true, key: hash(shapeKey) };
      familyOfShape.set(shapeKey, family);
      familyOfShape.set(idsKey, family);
    }
    const attrs: Record<string, string> = {
      ShapeCategory: category,
      Family: family.family,
      Type: family.type,
      ShapeKey: family.key,
      ...(freeColumn ? { ColumnFree: '1' } : {}),
    };
    if (family.first) {
      // The shape travels once, with the first instance: feet, in the family's frame.
      attrs.Shape = JSON.stringify({ pieces });
      family.first = false;
    }
    const host = el.host ? keyOfGid.get(el.host) : undefined;
    // The opening it fills, as a box in the family's frame (feet): what the wall is cut by, and the size of the
    // door or window family's own opening.
    const opening = el.opening ? shapes.elements.get(el.opening) : undefined;
    if (host && opening) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const piece of opening.pieces) {
        const g = shapes.geometries.get(piece.geometry);
        if (!g) continue;
        const m = piece.matrix;
        for (let i = 0; i < g.verts.length; i += 3) {
          const x = g.verts[i], y = g.verts[i + 1], zz = g.verts[i + 2];
          const f = toFamily([m[0] * x + m[4] * y + m[8] * zz + m[12], m[1] * x + m[5] * y + m[9] * zz + m[13], m[2] * x + m[6] * y + m[10] * zz + m[14]]);
          for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], f[k] * FEET); mx[k] = Math.max(mx[k], f[k] * FEET); }
        }
      }
      // 🔴 A STEPPED OPENING (a rebate: GNI model_54 25-10, 35 walls 5 cm off around their windows): narrower at the
      // face than inside; the modelling tool's family cuts one rectangle, so that rectangle is the narrowest slice of it across the
      // wall (the face's frame the window sits in), through it all across. A box: every slice the same.
      {
        const fam = openingParts(shapes, opening.gid).flatMap((part) => part.pts).map((p) => toFamily(p).map((v) => v * FEET));
        const slices = new Map<number, number[][]>();
        for (const f of fam) { const k = Math.round(f[1] * 200); slices.set(k, [...(slices.get(k) ?? []), f]); }
        let best: number[] | null = null;
        for (const pts of slices.values()) {
          if (pts.length < 4) continue;
          const r = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[2])), Math.max(...pts.map((p) => p[2]))];
          if (r[1] - r[0] < 0.1 || r[3] - r[2] < 0.1) continue;
          if (!best || (r[1] - r[0]) * (r[3] - r[2]) < (best[1] - best[0]) * (best[3] - best[2]) - 1e-6) best = r;
        }
        if (best && slices.size > 2) { mn[0] = best[0]; mx[0] = best[1]; mn[2] = best[2]; mx[2] = best[3]; }
        // …and the wider steps, each its own box between two slices (their rectangles' overlap: the step's own plane
        // holds both), for the family to cut as voids of its own (r51: the narrowest alone left the rebates whole).
        if (best && slices.size > 2) {
          const planes = [...slices.entries()].sort((a, b) => a[0] - b[0]).map(([, pts]) => ({
            y: pts[0][1],
            r: [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[2])), Math.max(...pts.map((p) => p[2]))],
          }));
          const steps: number[][] = [];
          for (let k = 0; k + 1 < planes.length; k++) {
            const a = planes[k].r, b = planes[k + 1].r;
            const r = [Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])];
            if (r[1] - r[0] < 0.1 || r[3] - r[2] < 0.1 || planes[k + 1].y - planes[k].y < 0.01) continue;
            if (r[0] < best[0] - 0.016 || r[1] > best[1] + 0.016 || r[2] < best[2] - 0.016 || r[3] > best[3] + 0.016)
              steps.push([r[0], planes[k].y, r[2], r[1], planes[k + 1].y, r[3]].map((v) => round(v, 1e-5)));
          }
          if (steps.length) attrs.OpeningSteps = JSON.stringify(steps);
          if (typeof process !== 'undefined' && process.env?.RECIPE_TRACE) console.error(`[opening-steps] ${el.gid}: ${planes.length} planes, narrowest ${JSON.stringify(best.map((v) => +v.toFixed(3)))}, steps ${JSON.stringify(steps)}`);
        }
      }
      if (Number.isFinite(mn[0])) attrs.Opening = [...mn, ...mx].map((v) => round(v, 1e-5)).join(',');
      // (TRIAL, off unless RECIPE_CUT_LOST: whether its wall's mesh draws the hole — some of the wall's corners inside
      // the opening's box, above the wall's foot — for the applier to cut the wall when the modelling tool, unable to cut it, takes
      // the hosted door away: GNI model_28, 3 of 3 placed again free-standing, their walls whole, twice the IFC's volume.
      // Not where the file's wall has no hole: model_89's walls are whole in the IFC too.)
      if (typeof process !== 'undefined' && process.env?.RECIPE_CUT_LOST && el.host && Number.isFinite(mn[0])) {
        const op = openingParts(shapes, opening.gid).flatMap((part) => part.pts);
        const wall = pointsOf(shapes, el.host);
        if (op.length && wall.length) {
          const lo = [0, 1, 2].map((k) => Math.min(...op.map((p) => p[k])) - 0.01), hi = [0, 1, 2].map((k) => Math.max(...op.map((p) => p[k])) + 0.01);
          const foot = Math.min(...wall.map((p) => p[2])) + 0.01;
          const inside = wall.filter((p) => p[0] > lo[0] && p[0] < hi[0] && p[1] > lo[1] && p[1] < hi[1] && p[2] > Math.max(lo[2], foot) && p[2] < hi[2]).length;
          if (inside >= 4) attrs.CutIfLost = '1';
          if (process.env?.RECIPE_TRACE) console.error(`[cut-if-lost] ${el.gid}: ${inside} of its wall's corners in its opening → ${inside >= 4 ? 'cut' : 'not'}`);
        }
      }
    }
    // 🔴 A HOSTED DOOR OR WINDOW WITH NO OPENING OF ITS OWN IN THE FILE (the cabin's four windows, 07-12: its walls written with
    // their holes in them, the windows tied to no opening element): its opening is its own extent — as wide and as tall as it
    // is, through the wall. With none, its family cut nothing, and the south wall stood whole behind them, 4.8 m³ too much.
    // (Or one whose opening element has no shape to measure.)
    if (host && /^IFC(DOOR|WINDOW)$/i.test(el.ifcClass) && !attrs.Opening) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const p of pieces) for (let i = 0; i + 2 < p.v.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p.v[i + k]); mx[k] = Math.max(mx[k], p.v[i + k]); }
      // (Across the wall: through it whatever its thickness, two feet each way.)
      if (Number.isFinite(mn[0]) && mx[0] - mn[0] > 0.1 && mx[2] - mn[2] > 0.1) attrs.Opening = [mn[0], Math.min(mn[1], -2), mn[2], mx[0], Math.max(mx[1], 2), mx[2]].map((v) => round(v, 1e-5)).join(',');
    }
    out.push({
      key: `${fileId}:${el.gid}:shape`,
      attrs,
      at: [at[0], at[1], at[2]],
      rotationDeg: (angle * 180) / Math.PI,
      ...(host ? { host } : {}),
    });
  }
  return out;
}

/** A family name the modelling tool takes: no characters it refuses, not empty, not too long. */
function clean(name: string): string {
  const plain = name.replace(/[\\:{}[\]|;<>?`~]/g, '-').replace(/\s+/g, ' ').trim();
  return (plain || 'Shape').slice(0, 120);
}

/** A short stable key for a shape (FNV-1a, base 36). */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** World points of an element of `shapes` (metres). */
/**
 * The openings nothing fills (a niche, a pass-through), in the walls that `written` builds: each its points flat
 * (metres, the file's frame) and the change of the wall it is cut in. A door's or window's opening is cut by its family.
 */
export function openingsFromShapes(shapes: SourceShapes, written: ReadonlySet<string>, fileId: string): { key: string; host: string; box: number[] }[] {
  const wallKey = new Map<string, string>();
  for (const key of written) {
    const [, gid, kind] = key.split(':');
    if (gid && /^run/.test(kind ?? '') && !wallKey.has(gid)) wallKey.set(gid, key);
  }
  const out: { key: string; host: string; box: number[] }[] = [];
  for (const el of shapes.elements.values()) {
    if (el.ifcClass.toUpperCase() !== 'IFCOPENINGELEMENT' || !el.host) continue;
    const host = wallKey.get(el.host);
    const trace = typeof process !== 'undefined' && process.env?.RECIPE_TRACE;
    if (!host) { if (trace) console.error(`[opening] ${el.gid}: its wall ${el.host} not written as a run`); continue; }
    // 🔴 EACH PIECE ITS OWN OPENING: the modelling tool writes a wall's edited profile as one opening of several extrusions
    // (Savoyvilla: walls twice the IFC's volume, their two-box openings failing the rectangle test as a whole, 23-10).
    // (And the pieces of one geometry that touch nothing of each other, apart: web-ifc may give the two as one.)
    for (const part of openingParts(shapes, el.gid)) {
    const pts = part.pts;
    if (pts.length < 4) continue;
    // A RECTANGLE IN THE WALL, or not cut: the modelling tool cuts a wall only with rectangles, and the extent of an opening under
    // a sloped top cut half its wall away (racbasic's SIP gable wall: 0.61 m³ for the IFC's 1.19; 21-10). Its volume
    // against its box along the wall's axis says.
    const axis = wallAxis(pointsOf(shapes, el.host));
    if (!axis) continue;
    const along = pts.map((p) => (p[0] - axis.a[0]) * axis.u[0] + (p[1] - axis.a[1]) * axis.u[1]);
    const across = pts.map((p) => -(p[0] - axis.a[0]) * axis.u[1] + (p[1] - axis.a[1]) * axis.u[0]);
    const span = (v: number[]) => Math.max(...v) - Math.min(...v);
    const box = span(along) * span(across) * span(pts.map((p) => p[2]));
    if (!(box > 0) || Math.abs(part.volume) < 0.75 * box) { if (trace) console.error(`[opening] ${el.gid}: not a box (${part.volume.toFixed(3)} of ${box.toFixed(3)}: ${span(along).toFixed(3)} along ${span(across).toFixed(3)} across ${span(pts.map((p) => p[2])).toFixed(3)} up, axis ${JSON.stringify(axis.u.map((v) => +v.toFixed(3)))})`); continue; } // boxes measured 0.81..0.92, the others 0.42..0.62
    // 🔴 THROUGH IT, or not a hole to cut (Savoyvilla r52: a 15 cm band under a partition's top taken out of 11 of its
    // 12 cm, its 1 cm render left on one face, cut right through by the rectangle): from face to face of its wall,
    // to 5 mm.
    const hostAcross = pointsOf(shapes, el.host).map((p) => -(p[0] - axis.a[0]) * axis.u[1] + (p[1] - axis.a[1]) * axis.u[0]);
    if (hostAcross.length && (Math.min(...across) > Math.min(...hostAcross) + 0.005 || Math.max(...across) < Math.max(...hostAcross) - 0.005)) {
      if (trace) console.error(`[opening] ${el.gid}: not through its wall (across ${Math.min(...across).toFixed(3)}..${Math.max(...across).toFixed(3)}, its wall ${Math.min(...hostAcross).toFixed(3)}..${Math.max(...hostAcross).toFixed(3)})`);
      continue;
    }
    if (trace && process.env?.RECIPE_GID === el.gid) console.error(`[opening] ${el.gid} part ${part.index}/${part.of}: a box (${part.volume.toFixed(4)} of ${box.toFixed(4)}: ${span(along).toFixed(3)} along ${span(across).toFixed(3)} across ${span(pts.map((p) => p[2])).toFixed(3)} up, ${pts.length} points)`);
    // Its points, not a box: the wall may run at any angle, and the applier takes their extent along it.
    out.push({ key: `${fileId}:${el.gid}:opening${part.index === 0 && part.of === 1 ? '' : `#${part.index}`}`, host, box: pts.flat() });
    }
  }
  return out;
}

/**
 * A prism's profile in its canonical way: centred on its box, and turned (a vertical prism, about Z: its principal axes,
 * or for a round one its outermost points, tried) or put end for end (a lying one: Z turned half a turn mirrors its
 * profile across the vertical), whichever writes the smallest key. `turn`: radians the instance turns more about Z;
 * `centre`: where the profile's centre is in the family's frame before the turn (feet).
 */
function canonicalPrism(prism: { axis: number; loops: [number, number][][] }): { axis: number; loops: [number, number][][]; key: string; centre: [number, number]; turn: number; flipped: boolean } {
  const all = prism.loops.flat();
  // The centre: the mean of its points, the same however it is turned (a box's middle is not).
  const c: [number, number] = [all.reduce((x, p) => x + p[0], 0) / all.length, all.reduce((x, p) => x + p[1], 0) / all.length];
  // A ROUND ONE (a faceted circle, or a tube's two) is the same whatever its roll: each regular loop about the centre
  // laid with a vertex at angle 0 (a 22-gon of 10 mm moves by 0.1 mm at most).
  const centred = prism.loops.map((l) => {
    const q = l.map(([a, b]) => [a - c[0], b - c[1]] as [number, number]);
    const r = q.map(([a, b]) => Math.hypot(a, b));
    const mean = r.reduce((x, y) => x + y, 0) / r.length;
    if (q.length < 8 || mean <= 0 || r.some((x) => Math.abs(x - mean) > 0.02 * mean)) return q;
    // 🔴 And evenly spaced round it (a client model's 85 «WC Ceiling Slot», a 150 x 100 U of 2 mm, its 8 corners all near one
    // radius, were made solid octagons, 30 times their volume, 24-10): each step a 1/n turn, to a tenth of it.
    const step = (2 * Math.PI) / q.length;
    for (let i = 0; i < q.length; i++) {
      const a = Math.atan2(q[i][1], q[i][0]), b = Math.atan2(q[(i + 1) % q.length][1], q[(i + 1) % q.length][0]);
      const d = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      if (Math.abs(d - step) > 0.1 * step) return q;
    }
    const area = q.reduce((sum, p, i) => { const n = q[(i + 1) % q.length]; return sum + p[0] * n[1] - n[0] * p[1]; }, 0);
    const dir = area >= 0 ? 1 : -1;
    return q.map((_, k) => [mean * Math.cos((dir * 2 * Math.PI * k) / q.length), mean * Math.sin((dir * 2 * Math.PI * k) / q.length)] as [number, number]);
  });
  const keyOf = (loops: [number, number][][]) => {
    const norm = loops.map((l) => {
      const q = l.map(([a, b]) => `${Math.round(a * 304.8)},${Math.round(b * 304.8)}`);
      let best = 0;
      for (let i = 1; i < q.length; i++) if (q[i] < q[best]) best = i;
      return [...q.slice(best), ...q.slice(0, best)].join(';');
    });
    return norm.sort().join('|');
  };
  const turned = (loops: [number, number][][], t: number) => {
    const ct = Math.cos(-t), st = Math.sin(-t);
    return loops.map((l) => l.map(([a, b]) => [ct * a - st * b, st * a + ct * b] as [number, number]));
  };
  const candidates: { loops: [number, number][][]; turn: number; flipped: boolean }[] = [];
  // Lying along Y is lying along X a quarter turn about Z: its profile (z, x) becomes (y, z) = (-x, z).
  let axis = prism.axis, base = 0, lying = centred;
  if (axis === 1) { axis = 0; base = Math.PI / 2; lying = centred.map((l) => l.map(([a, b]) => [-b, a] as [number, number])); }
  if (axis === 2) {
    // The principal axes of the points, and for a round one each outermost point brought to angle 0.
    let sxx = 0, syy = 0, sxy = 0;
    const pts = centred.flat();
    for (const [a, b] of pts) { sxx += a * a; syy += b * b; sxy += a * b; }
    const angles = new Set<number>();
    const principal = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    for (let k = 0; k < 4; k++) angles.add(principal + (k * Math.PI) / 2);
    const r = pts.map(([a, b]) => Math.hypot(a, b));
    const far = Math.max(...r);
    const outer = pts.filter((_, i) => r[i] > far - 0.003);
    if (Math.abs(sxx - syy) < 1e-3 * (sxx + syy) || outer.length > 4)
      for (const [a, b] of outer.slice(0, 64)) angles.add(Math.atan2(b, a));
    for (const t of angles) candidates.push({ loops: turned(centred, t), turn: t, flipped: false });
  } else {
    // Lying along X or Y: half a turn about Z sends it end for end and mirrors the profile's first axis.
    candidates.push({ loops: lying, turn: 0, flipped: false });
    candidates.push({ loops: lying.map((l) => l.map(([a, b]) => [-a, b] as [number, number]).reverse()), turn: Math.PI, flipped: true });
  }
  let best = candidates[0], bestKey = keyOf(best.loops);
  for (const one of candidates.slice(1)) { const k = keyOf(one.loops); if (k < bestKey) { best = one; bestKey = k; } }
  return { axis, loops: best.loops, key: bestKey, centre: c, turn: base + best.turn, flipped: best.flipped };
}

/**
 * The piece as a prism along one of its frame's axes, or null: every point on one of two planes across that axis, and
 * the cap on the first plane a closed outline (with its holes). Feet, in the family's frame; the outline in the two
 * other axes' order ((axis+1)%3, (axis+2)%3).
 */
export function prismOf(piece: { v: number[]; t: number[] }): { axis: number; from: number; length: number; loops: [number, number][][] } | null {
  const tol = 1e-3;
  const n = piece.v.length / 3;
  if (n < 6) return null;
  // The longest way first: a box is a prism every way, and its length is what varies between a type's pieces.
  const extent = [0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { const c = piece.v[i * 3 + k]; lo = Math.min(lo, c); hi = Math.max(hi, c); } return hi - lo; });
  for (const axis of [0, 1, 2].sort((a, b) => extent[b] - extent[a])) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) { const c = piece.v[i * 3 + axis]; lo = Math.min(lo, c); hi = Math.max(hi, c); }
    if (hi - lo < 0.01) continue;
    let ok = true;
    for (let i = 0; i < n && ok; i++) { const c = piece.v[i * 3 + axis]; if (Math.abs(c - lo) > tol && Math.abs(c - hi) > tol) ok = false; }
    if (!ok) continue;
    const u = (axis + 1) % 3, w = (axis + 2) % 3;
    // Points welded to 0.1 mm in the cap's plane, so the cap's triangles share their corners.
    const id = new Map<string, number>();
    const pts: [number, number][] = [];
    const at = (i: number) => {
      const p: [number, number] = [piece.v[i * 3 + u], piece.v[i * 3 + w]];
      const k = `${Math.round(p[0] * 3048)},${Math.round(p[1] * 3048)}`;
      if (!id.has(k)) { id.set(k, pts.length); pts.push(p); }
      return id.get(k)!;
    };
    const capTris: number[][] = [];
    for (let t = 0; t + 2 < piece.t.length; t += 3) {
      const tri = [piece.t[t], piece.t[t + 1], piece.t[t + 2]];
      if (!tri.every((i) => Math.abs(piece.v[i * 3 + axis] - lo) <= tol)) continue;
      const q = tri.map(at);
      if (q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) continue;
      capTris.push(q);
    }
    if (capTris.length === 0) continue;
    // 🔴 EACH EDGE CUT AT THE CORNERS THAT LIE ON IT (31-10, GNI model_7_arc's 22 «Shading_lessVertical», a frame with a 3 cm
    // bar between two holes: the file's triangles leave T junctions, a long side against the bar's short end, so that end
    // counted as boundary, the two holes chained as one and the bar lost, 0.29 m³ for 0.37).
    const onEdge = (a: number, b: number) => {
      const [p, q] = [pts[a], pts[b]];
      const d = [q[0] - p[0], q[1] - p[1]], len2 = d[0] * d[0] + d[1] * d[1];
      const inner: { t: number; id: number }[] = [];
      if (pts.length <= 3000) for (let i = 0; i < pts.length; i++) {
        if (i === a || i === b) continue;
        const t = ((pts[i][0] - p[0]) * d[0] + (pts[i][1] - p[1]) * d[1]) / len2;
        if (t <= 1e-6 || t >= 1 - 1e-6) continue;
        const off = Math.abs((pts[i][0] - p[0]) * d[1] - (pts[i][1] - p[1]) * d[0]) / Math.sqrt(len2);
        if (off < 3e-4) inner.push({ t, id: i });
      }
      return [a, ...inner.sort((x, y) => x.t - y.t).map((one) => one.id), b];
    };
    const directed: [number, number][] = [];
    for (const tri of capTris) for (let k = 0; k < 3; k++) {
      const chain = onEdge(tri[k], tri[(k + 1) % 3]);
      for (let j = 0; j + 1 < chain.length; j++) directed.push([chain[j], chain[j + 1]]);
    }
    const edges = new Map<string, number>();
    for (const [a, b] of directed) { const key = a < b ? `${a},${b}` : `${b},${a}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
    // Boundary: edges of one triangle only, chained into loops.
    const next = new Map<number, number[]>();
    for (const [a, b] of directed) {
      if (edges.get(a < b ? `${a},${b}` : `${b},${a}`) !== 1) continue;
      next.set(a, [...(next.get(a) ?? []), b]);
    }
    if ([...next.values()].some((v) => v.length !== 1)) continue;
    const loops: [number, number][][] = [];
    const left = new Set(next.keys());
    while (left.size) {
      const start = left.values().next().value as number;
      const loop: [number, number][] = [];
      let cur = start, guard = 0;
      do { loop.push(pts[cur]); left.delete(cur); cur = next.get(cur)![0]; } while (cur !== start && guard++ < 100000 && next.has(cur));
      if (cur !== start || loop.length < 3) { loops.length = 0; break; }
      // Collinear corners out: a fan leaves points along straight edges.
      const clean = loop.filter((p, i) => {
        const a = loop[(i - 1 + loop.length) % loop.length], b = loop[(i + 1) % loop.length];
        return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-7;
      });
      loops.push(clean.map(([x, y]) => [round(x, 1e-5), round(y, 1e-5)] as [number, number]));
    }
    if (loops.length === 0 || loops.some((l) => l.length < 3)) continue;
    // The cap and the far end the same outline: each cap point has its twin at the other end.
    // 🔴 EVERY point's twin, both ways (the Conference Center's 82 eccentric duct transitions, a big circle to a small
    // one, were taken for cylinders of the big one: 3 points at the far end were enough, 24-10). To a millimetre.
    const endKeys = (at: number) => {
      const keys = new Set<string>();
      for (let i = 0; i < n; i++) if (Math.abs(piece.v[i * 3 + axis] - at) <= tol) keys.add(`${Math.round(piece.v[i * 3 + u] * 304.8)},${Math.round(piece.v[i * 3 + w] * 304.8)}`);
      return keys;
    };
    const near = (keys: Set<string>, k: string) => {
      const [a, b] = k.split(',').map(Number);
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) if (keys.has(`${a + da},${b + db}`)) return true;
      return false;
    };
    const loKeys = endKeys(lo), hiKeys = endKeys(hi);
    if (hiKeys.size < 3 || [...loKeys].some((k) => !near(hiKeys, k)) || [...hiKeys].some((k) => !near(loKeys, k))) continue;
    return { axis, from: lo, length: hi - lo, loops };
  }
  return null;
}

/**
 * The rooms: each IfcSpace as a point inside its floor (the middle of the largest triangle of its bottom), its bottom
 * and its height (metres, the file's frame), its number (Name) and name (LongName). A room is the walls' to bound, as
 * in the modelling tool: placed at that point after them, it takes their outline.
 */
export function roomsFromShapes(shapes: SourceShapes, fileId: string): { key: string; at: [number, number, number]; height: number; number: string; name: string }[] {
  const out: { key: string; at: [number, number, number]; height: number; number: string; name: string }[] = [];
  for (const el of shapes.elements.values()) {
    if (el.ifcClass.toUpperCase() !== 'IFCSPACE') continue;
    let lo = Infinity, hi = -Infinity;
    const tris: number[][][] = [];
    for (const piece of el.pieces) {
      const g = shapes.geometries.get(piece.geometry);
      if (!g) continue;
      const m = piece.matrix;
      const P = (i: number) => {
        const x = g.verts[i * 3], y = g.verts[i * 3 + 1], z = g.verts[i * 3 + 2];
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      for (let t = 0; t + 2 < g.tris.length; t += 3) {
        const tri = [P(g.tris[t]), P(g.tris[t + 1]), P(g.tris[t + 2])];
        for (const p of tri) { lo = Math.min(lo, p[2]); hi = Math.max(hi, p[2]); }
        tris.push(tri);
      }
    }
    if (!Number.isFinite(lo) || hi - lo < 0.1) continue;
    let best: number[][] | null = null, bestArea = 0;
    for (const tri of tris) {
      if (!tri.every((p) => Math.abs(p[2] - lo) < 1e-3)) continue;
      const area = Math.abs((tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) - (tri[2][0] - tri[0][0]) * (tri[1][1] - tri[0][1])) / 2;
      if (area > bestArea) { bestArea = area; best = tri; }
    }
    if (!best) continue;
    out.push({
      key: `${fileId}:${el.gid}:room`,
      at: [(best[0][0] + best[1][0] + best[2][0]) / 3, (best[0][1] + best[1][1] + best[2][1]) / 3, lo],
      height: hi - lo,
      number: el.name ?? '',
      name: el.longName ?? el.name ?? '',
    });
  }
  return out;
}

/** A wall's long axis in plan, from its two farthest points: a start and the unit along it. */
function wallAxis(pts: number[][]): { a: number[]; u: number[] } | undefined {
  if (pts.length < 2) return undefined;
  let a = pts[0], b = pts[0], far = 0;
  for (const p of pts) { const d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (d > far) { far = d; b = p; } }
  far = 0;
  for (const p of pts) { const d = Math.hypot(p[0] - b[0], p[1] - b[1]); if (d > far) { far = d; a = p; } }
  if (far < 0.1) return undefined;
  // 🔴 ITS SIDES, NOT ITS DIAGONAL (GNI model_3_structure 25-10: a 1.7 m wall 0.2 thick, its farthest points corner to
  // corner 6.7° off, its door-less openings measured as no box and left uncut): the smallest rectangle round its plan,
  // along a side of its hull, its longer side the axis.
  const flat = [...new Map(pts.map((p) => [`${Math.round(p[0] * 1e3)},${Math.round(p[1] * 1e3)}`, [p[0], p[1]]])).values()].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: number[], p: number[], q: number[]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (list: number[][]) => { const h: number[][] = []; for (const p of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  const hull = flat.length >= 3 ? [...half(flat), ...half([...flat].reverse())] : flat;
  let best: { area: number; u: number[] } | undefined;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 1e-3) continue;
    const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
    const al = hull.map((h) => h[0] * u[0] + h[1] * u[1]), ac = hull.map((h) => -h[0] * u[1] + h[1] * u[0]);
    const la = Math.max(...al) - Math.min(...al), lc = Math.max(...ac) - Math.min(...ac);
    const area = la * lc;
    if (!best || area < best.area - 1e-9) best = { area, u: la >= lc ? u : [-u[1], u[0]] };
  }
  if (best) {
    const u = best.u;
    if (u[0] * (b[0] - a[0]) + u[1] * (b[1] - a[1]) < 0) { u[0] = -u[0]; u[1] = -u[1]; }
    return { a, u };
  }
  return { a, u: [(b[0] - a[0]) / far, (b[1] - a[1]) / far] };
}

/** An element's triangles placed, split into the bodies that share no vertex: each its points and volume. */
function openingParts(shapes: SourceShapes, gid: string): { pts: number[][]; volume: number; index: number; of: number }[] {
  const el = shapes.elements.get(gid);
  if (!el) return [];
  const points: number[][] = [];
  const tris: number[] = [];
  const at = new Map<string, number>();
  for (const piece of el.pieces) {
    const g = shapes.geometries.get(piece.geometry);
    if (!g) continue;
    const m = piece.matrix;
    const local: number[] = [];
    for (let i = 0; i < g.verts.length; i += 3) {
      const x = g.verts[i], y = g.verts[i + 1], z = g.verts[i + 2];
      const p = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      const k = p.map((c) => Math.round(c * 1e4)).join(',');
      let id = at.get(k);
      if (id === undefined) { id = points.length; at.set(k, id); points.push(p); }
      local.push(id);
    }
    for (let t = 0; t + 2 < g.tris.length; t += 3) tris.push(local[g.tris[t]], local[g.tris[t + 1]], local[g.tris[t + 2]]);
  }
  const root = points.map((_, i) => i);
  const find = (i: number): number => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  for (let t = 0; t < tris.length; t += 3) { const a = find(tris[t]); root[find(tris[t + 1])] = a; root[find(tris[t + 2])] = a; }
  const groups = new Map<number, { pts: Set<number>; volume: number }>();
  for (let t = 0; t < tris.length; t += 3) {
    const r = find(tris[t]);
    let g = groups.get(r);
    if (!g) { g = { pts: new Set(), volume: 0 }; groups.set(r, g); }
    const [a, b, c] = [points[tris[t]], points[tris[t + 1]], points[tris[t + 2]]];
    g.volume += dot(a, cross(b, c)) / 6;
    g.pts.add(tris[t]); g.pts.add(tris[t + 1]); g.pts.add(tris[t + 2]);
  }
  const list = [...groups.values()];
  return list.map((g, index) => ({ pts: [...g.pts].map((i) => points[i]), volume: g.volume, index, of: list.length }));
}

/** An element's enclosed volume (m³), its triangles placed: the divergence sum. */
// (Not called since 4ecd5f7; exported so it is kept for the recipe: unused, lint and tsc stopped the 23-10 publish.)
export function volumeOf(shapes: SourceShapes, gid: string, only?: number): number {
  const el = shapes.elements.get(gid);
  let v = 0;
  if (!el) return v;
  for (const piece of only === undefined ? el.pieces : [el.pieces[only]]) {
    const g = shapes.geometries.get(piece.geometry);
    if (!g) continue;
    const m = piece.matrix;
    const P = (i: number) => {
      const x = g.verts[i * 3], y = g.verts[i * 3 + 1], z = g.verts[i * 3 + 2];
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    };
    for (let t = 0; t + 2 < g.tris.length; t += 3) v += dot(P(g.tris[t]), cross(P(g.tris[t + 1]), P(g.tris[t + 2]))) / 6;
  }
  return v;
}

/**
 * Its shape's extent ACROSS a line at one spot: cut by the vertical plane `t` along `d` from `origin` (plan, metres), at
 * height `z`, the least and most it reaches along the line's normal (left of `d`). Null where the plane misses it. What a
 * box's corners cannot say: a wall notched over part of its length is as thick as its type at the notch's ends.
 */
export function extentAcross(shapes: SourceShapes, gid: string, origin: number[], d: number[], t: number, z: number): { lo: number; hi: number } | null {
  const el = shapes.elements.get(gid);
  if (!el) return null;
  const along = (p: number[]) => (p[0] - origin[0]) * d[0] + (p[1] - origin[1]) * d[1];
  const acr = (p: number[]) => -(p[0] - origin[0]) * d[1] + (p[1] - origin[1]) * d[0];
  let lo = Infinity, hi = -Infinity;
  for (const piece of el.pieces) {
    const g = shapes.geometries.get(piece.geometry);
    if (!g) continue;
    const m = piece.matrix;
    const W = (i: number) => {
      const x = g.verts[i * 3], y = g.verts[i * 3 + 1], zz = g.verts[i * 3 + 2];
      return [m[0] * x + m[4] * y + m[8] * zz + m[12], m[1] * x + m[5] * y + m[9] * zz + m[13], m[2] * x + m[6] * y + m[10] * zz + m[14]];
    };
    for (let i = 0; i + 2 < g.tris.length; i += 3) {
      const tri = [W(g.tris[i]), W(g.tris[i + 1]), W(g.tris[i + 2])];
      // The triangle's crossing of the plane: a segment in (across, z).
      const cut: number[][] = [];
      for (let k = 0; k < 3; k++) {
        const p = tri[k], q = tri[(k + 1) % 3], sp = along(p) - t, sq = along(q) - t;
        if ((sp < 0) === (sq < 0) || sp === sq) continue;
        const r = sp / (sp - sq);
        cut.push([acr(p) + r * (acr(q) - acr(p)), p[2] + r * (q[2] - p[2])]);
      }
      if (cut.length !== 2) continue;
      const [a, b] = cut;
      if ((a[1] - z) * (b[1] - z) > 0 || a[1] === b[1]) continue;
      const u = a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      lo = Math.min(lo, u); hi = Math.max(hi, u);
    }
  }
  return Number.isFinite(lo) ? { lo, hi } : null;
}

export function pointsOf(shapes: SourceShapes, gid: string, only?: number): number[][] {
  const el = shapes.elements.get(gid);
  const out: number[][] = [];
  if (!el) return out;
  for (const piece of only === undefined ? el.pieces : [el.pieces[only]]) {
    const g = shapes.geometries.get(piece.geometry);
    if (!g) continue;
    const m = piece.matrix;
    for (let i = 0; i < g.verts.length; i += 3) {
      const x = g.verts[i], y = g.verts[i + 1], z = g.verts[i + 2];
      out.push([m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]);
    }
  }
  return out;
}

/**
 * 🔴 A CURTAIN WALL'S PANELS THAT ARE NO PLAIN SHEET (24-10: DACH's 155 louvre panels, «Lamellenelement», and the
 * Conference Center's 158 came out as the modelling tool's flat glass): each with the point its shape is centred on, for the
 * curtain wall to leave its cell empty and the panel to be made as a family of its own shape. Plain: one box (12
 * triangles); `sheet`, the panel's own thickness, kept for when one box is not enough to tell.
 */
export function shapedPanelsOf(shapes: SourceShapes, curtainGid: string, _sheet: number, wallNormal?: number[]): { gid: string; centre: number[] }[] {
  const out: { gid: string; centre: number[] }[] = [];
  for (const el of shapes.elements.values()) {
    if (el.parent !== curtainGid || !/^IFC(PLATE|COVERING|BUILDINGELEMENTPROXY)$/i.test(el.ifcClass) || el.pieces.length === 0) continue;
    const pts = pointsOf(shapes, el.gid);
    if (pts.length === 0) continue;
    let tris = 0;
    for (const piece of el.pieces) tris += (shapes.geometries.get(piece.geometry)?.tris.length ?? 0) / 3;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const p of pts) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
    // (One box: what the modelling tool's own system panel is; anything more drawn is the panel's own shape.)
    const plain = el.pieces.length === 1 && tris <= 12;
    // (Nor one box turned out of the wall's plane: a louvre's blade, DACH's «Lamellenelement», tilted.)
    if (plain && wallNormal) {
      const g = shapes.geometries.get(el.pieces[0].geometry);
      const m = el.pieces[0].matrix;
      let best = 0, bn: number[] | null = null;
      if (g) for (let i = 0; i + 2 < g.tris.length; i += 3) {
        const W = (k: number) => { const x = g.verts[k * 3], y = g.verts[k * 3 + 1], z = g.verts[k * 3 + 2]; return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]; };
        const a = W(g.tris[i]), b = W(g.tris[i + 1]), c = W(g.tris[i + 2]);
        const n = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
        const area = Math.hypot(n[0], n[1], n[2]);
        if (area > best) { best = area; bn = n.map((v) => v / area); }
      }
      if (typeof process !== 'undefined' && process.env?.RECIPE_CW_DEBUG && curtainGid.includes(process.env.RECIPE_CW_DEBUG)) console.error(`[tilt-debug] ${el.gid} n ${bn?.map((v) => v.toFixed(3))} wall ${wallNormal.map((v) => v.toFixed(3))}`);
      if (bn && Math.abs(bn[0] * wallNormal[0] + bn[1] * wallNormal[1]) < 0.996) { out.push({ gid: el.gid, centre: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2] }); continue; }
    }
    if (typeof process !== 'undefined' && process.env?.RECIPE_CW_DEBUG && curtainGid.includes(process.env.RECIPE_CW_DEBUG)) console.error(`[panel-debug] ${el.gid} pieces ${el.pieces.length} tris ${tris} plain ${plain}`);
    if (plain) continue;
    out.push({ gid: el.gid, centre: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2] });
  }
  return out;
}

/**
 * 🔴 A WALL'S TOP AS ITS SHAPE DRAWS IT (24-10: the modelling tool exports an edited profile as the wall's box less polygonal
 * openings with nothing in them, which the converter does not read as an elevation; racbasic's 530178 came out 6.3 m³
 * for 1.2, Savoyvilla's walls twice their volume). Read off the wall's own mesh, its holes already cut: the face that
 * looks out along its normal, outermost, flattened onto [along, z] from `from`; its outline's upper chain, from its
 * highest point at one end to its highest at the other. Null when that top is flat and level (a box's), or the shape
 * says nothing clear. Bottom notches (doors) and holes (windows) are not read: they cut their own openings.
 */
export function wallTopOf(shapes: SourceShapes, gid: string, from: number[], to: number[], wholeOutline = false): { lo: number; hi: number; bottom: number; chain: [number, number][]; outline?: [number, number][]; holes?: [number, number][][]; pieces?: [number, number][][] } | null {
  const el = shapes.elements.get(gid);
  if (!el) return null;
  const L = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (!(L > 0.1)) return null;
  const d = [(to[0] - from[0]) / L, (to[1] - from[1]) / L];
  const nrm = [-d[1], d[0]];
  type Tri = { a: number[]; b: number[]; c: number[]; across: number };
  const facing: Tri[] = [];
  for (const piece of el.pieces) {
    const g = shapes.geometries.get(piece.geometry);
    if (!g) continue;
    const m = piece.matrix;
    const W = (i: number) => {
      const x = g.verts[i * 3], y = g.verts[i * 3 + 1], z = g.verts[i * 3 + 2];
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    };
    for (let i = 0; i + 2 < g.tris.length; i += 3) {
      const a = W(g.tris[i]), b = W(g.tris[i + 1]), c = W(g.tris[i + 2]);
      const n = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
      const len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-9) continue;
      if (Math.abs((n[0] * nrm[0] + n[1] * nrm[1]) / len) < 0.995) continue;
      const across = ((a[0] + b[0] + c[0]) / 3 - from[0]) * nrm[0] + ((a[1] + b[1] + c[1]) / 3 - from[1]) * nrm[1];
      facing.push({ a, b, c, across });
    }
  }
  if (facing.length < 2) return null;
  // Flattened, welded at a millimetre; an edge used once is the outline's; its loops, the outline the one of largest area.
  const key = (p: number[]) => {
    const along = (p[0] - from[0]) * d[0] + (p[1] - from[1]) * d[1];
    return `${Math.round(along * 1000)},${Math.round(p[2] * 1000)}`;
  };
  const pt = (k: string) => k.split(',').map((n) => Number(n) / 1000) as [number, number];
  const loopsOf = (face: Tri[]) => {
    const edges = new Map<string, number>();
    const edgeKey = (u: string, v: string) => (u < v ? `${u}|${v}` : `${v}|${u}`);
    for (const t of face) {
      const ks = [key(t.a), key(t.b), key(t.c)];
      for (let k = 0; k < 3; k++) {
        const u = ks[k], v = ks[(k + 1) % 3];
        if (u === v) continue;
        const e = edgeKey(u, v);
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    const next = new Map<string, string[]>();
    for (const [e, n] of edges) {
      if (n !== 1) continue;
      const [u, v] = e.split('|');
      (next.get(u) ?? next.set(u, []).get(u)!).push(v);
      (next.get(v) ?? next.set(v, []).get(v)!).push(u);
    }
    if (next.size < 3 || next.size > 4000) return null;
    const seen = new Set<string>();
    let best: [number, number][] | null = null;
    let bestArea = 0;
    const allLoops: { pts: [number, number][]; area: number }[] = [];
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const loop: string[] = [start];
      seen.add(start);
      let prev = '', cur = start;
      for (let guard = 0; guard < 5000; guard++) {
        const nb = (next.get(cur) ?? []).find((v) => v !== prev && !seen.has(v)) ?? null;
        if (!nb) break;
        loop.push(nb); seen.add(nb); prev = cur; cur = nb;
      }
      if (loop.length < 3) continue;
      const pts = loop.map(pt);
      let area = 0;
      for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
      allLoops.push({ pts, area: Math.abs(area) / 2 });
      if (Math.abs(area) / 2 > bestArea) { bestArea = Math.abs(area) / 2; best = pts; }
    }
    return best ? { best, bestArea, allLoops } : null;
  };
  // The outermost face (a layered wall has a face between each two)…
  const outer = Math.max(...facing.map((t) => t.across));
  let read0 = loopsOf(facing.filter((t) => t.across > outer - 0.005));
  // 🔴 …unless another of its faces is one larger piece (GNI model_58 25-10: a 6-layer «Exterior Wall» whose brick, its
  // outermost, is in 4 pieces and three of its layers run end to end; read as 4 walls, the first 11.6 m of 31): then
  // that face, the one whose largest loop is largest.
  const planes = [...new Set(facing.map((t) => Math.round(t.across * 200)))].map((k) => k / 200);
  if (planes.length > 1 && planes.length <= 24) {
    for (const at of planes) {
      if (Math.abs(at - outer) < 0.005) continue;
      const other = loopsOf(facing.filter((t) => Math.abs(t.across - at) < 0.0025));
      if (other && read0 && other.bestArea > read0.bestArea * 1.2) read0 = other;
    }
  }
  if (!read0) return null;
  const { best, allLoops } = read0;
  if (!best || best.length < 3) return null;
  const lo = Math.min(...best.map((p) => p[0])), hi = Math.max(...best.map((p) => p[0]));
  const bottom = Math.min(...best.map((p) => p[1])), topZ = Math.max(...best.map((p) => p[1]));
  if (!(hi - lo > 0.1) || !(topZ - bottom > 0.1)) return null;
  // 🔴 OR ITS WHOLE OUTLINE, asked for a wall nothing is hosted in (a client's model 24-10: K102 walls with a notch at their
  // end half way up, made whole boxes, 0.91 m³ for 0.52): the outline as it is, its straight-through corners left out;
  // null when it is a plain rectangle.
  if (wholeOutline) {
    const clean = best.filter((p, k, all) => {
      const a = all[(k - 1 + all.length) % all.length], b = all[(k + 1) % all.length];
      return Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) > 1e-4 * Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
    const inside = (p: [number, number], poly: [number, number][]) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
        if ((poly[i][1] > p[1]) !== (poly[j][1] > p[1]) && p[0] < ((poly[j][0] - poly[i][0]) * (p[1] - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c;
      return c;
    };
    const centre = (l: [number, number][]) => [l.reduce((t, p) => t + p[0], 0) / l.length, l.reduce((t, p) => t + p[1], 0) / l.length] as [number, number];
    // (And its holes, the outline's other loops of a tenth of a square metre or more: the openings the file cut.)
    // (A piece outside it counts from a hundredth: Schependomlaan's partitions keep a 35 mm post beyond their doorway,
    // 0.095 m², and were made whole boxes, 0.30 m³ for 0.11.)
    const holes = allLoops.filter((l) => l.pts !== best && l.area >= 0.01 && l.pts.length <= 200 && (l.area >= 0.1 || !inside(centre(l.pts), best!))).map((l) => l.pts);
    // 🔴 A loop not inside the outline is another piece of the wall, not a hole (Schependomlaan 24-10: a partition cut
    // through by a full-height opening, made of its larger piece alone, 0.50 m³ for 0.77): then no outline.
    // (Each such piece its own outline, made a wall of its own beside the largest.)
    const pieces = holes.filter((h) => !inside(centre(h), best!));
    // 🔴 AND THE OUTLINE MUST BE THE WALL (Duplex 24-10: a layered party wall whose outer layer stops short read as two
    // pieces, made 0.85 m³ for 2.86): its area, less its holes and with its pieces, times its thickness within 15 % of
    // the wall's own volume; else nothing is read.
    const areaOf = (l: [number, number][]) => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
    const thick = outer - Math.min(...facing.map((t) => t.across));
    let volume = 0;
    for (const piece of el.pieces) {
      const g = shapes.geometries.get(piece.geometry);
      if (!g) continue;
      const m = piece.matrix;
      const W = (i: number) => { const x = g.verts[i * 3], y = g.verts[i * 3 + 1], z = g.verts[i * 3 + 2]; return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]; };
      for (let i = 0; i + 2 < g.tris.length; i += 3) { const a = W(g.tris[i]), b = W(g.tris[i + 1]), c = W(g.tris[i + 2]); volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
    }
    const read = (areaOf(clean) - holes.filter((h) => !pieces.includes(h)).reduce((t, h) => t + areaOf(h), 0) + pieces.reduce((t, p) => t + areaOf(p), 0)) * thick;
    if (thick > 0.01 && Math.abs(volume) > 1e-6 && Math.abs(read - Math.abs(volume)) > 0.15 * Math.abs(volume)) return null;
    if (pieces.length) return { lo, hi, bottom, chain: [], outline: clean, holes: holes.filter((h) => !pieces.includes(h)), pieces };
    return (clean.length > 4 || holes.length) && clean.length <= 200 ? { lo, hi, bottom, chain: [], outline: clean, holes } : null;
  }
  // Its two ends' highest points, and the chain between them that runs over the top.
  const atEnd = (x: number) => best!.map((p, i) => ({ p, i })).filter(({ p }) => Math.abs(p[0] - x) < 0.003).sort((u, v) => v.p[1] - u.p[1])[0];
  const A = atEnd(lo), Bp = atEnd(hi);
  if (!A || !Bp) return null;
  const walk = (step: 1 | -1) => {
    const out: [number, number][] = [];
    for (let i = A.i, guard = 0; guard <= best!.length; i = (i + step + best!.length) % best!.length, guard++) {
      out.push(best![i]);
      if (i === Bp.i) return out;
    }
    return null;
  };
  const one = walk(1), other = walk(-1);
  const mean = (c: [number, number][] | null) => (c ? c.reduce((t, p) => t + p[1], 0) / c.length : -Infinity);
  let chain = mean(one) >= mean(other) ? one : other;
  if (!chain || chain.length < 2) return null;
  // Points on a straight line between their neighbours, left out.
  chain = chain.filter((p, k, all) => {
    if (k === 0 || k === all.length - 1) return true;
    const a = all[k - 1], b = all[k + 1];
    return Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) > 1e-4 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  // A top flat and level is a box's: nothing to say.
  if (chain.every((p) => Math.abs(p[1] - topZ) < 0.005)) return null;
  // (And the chain must run forward along the wall, over its top: a loop read wrong says nothing.)
  for (let k = 1; k < chain.length; k++) if (chain[k][0] < chain[k - 1][0] - 0.003) return null;
  if (chain.length > 200) return null;
  return { lo, hi, bottom, chain };
}

/**
 * 🔴 A WALL WHOSE TOP THE FILE SHOWS CUT BY A ROOF, ATTACHED TO IT (21-10: racbasic's partitions under its roof stood
 * flat-topped, 6-30 % more wall than the IFC, because the converter had not said they were attached). The wall's top
 * in the file is not level (its two ends' tops differ, or its middle stands above them), and a roof covers it from
 * just above: that roof's record id, or undefined.
 */
export function roofOverWall(shapes: SourceShapes, wallGid: string, roofs: { id: string; gid: string }[]): string | undefined {
  const pts = pointsOf(shapes, wallGid);
  if (pts.length < 4 || roofs.length === 0) return undefined;
  // The wall's long horizontal axis, from its two farthest points in plan.
  let a = pts[0], b = pts[0], far = 0;
  for (const p of pts) { const d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (d > far) { far = d; b = p; } }
  far = 0;
  for (const p of pts) { const d = Math.hypot(p[0] - b[0], p[1] - b[1]); if (d > far) { far = d; a = p; } }
  if (far < 0.3) return undefined;
  const ux = (b[0] - a[0]) / far, uy = (b[1] - a[1]) / far;
  const along = (p: number[]) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
  const top = Math.max(...pts.map((p) => p[2]));
  const topNear = (t: number) => Math.max(...pts.filter((p) => Math.abs(along(p) - t) < 0.05).map((p) => p[2]), -Infinity);
  const startTop = topNear(0), endTop = topNear(far);
  if (Math.abs(startTop - endTop) < 0.05 && top - Math.max(startTop, endTop) < 0.05) return undefined;
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  let best: { id: string; gap: number } | undefined;
  for (const roof of roofs) {
    const rp = pointsOf(shapes, roof.gid);
    if (rp.length === 0) continue;
    const xs = rp.map((p) => p[0]), ys = rp.map((p) => p[1]), zs = rp.map((p) => p[2]);
    if (cx < Math.min(...xs) - 0.2 || cx > Math.max(...xs) + 0.2 || cy < Math.min(...ys) - 0.2 || cy > Math.max(...ys) + 0.2) continue;
    const gap = Math.min(...zs) - top;
    if (gap > 1.5 || Math.max(...zs) < top - 0.05) continue;
    if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { id: roof.id, gap };
  }
  return best?.id;
}
