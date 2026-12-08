/**
 * QuiddleLooks — everything that can be chosen about a Quiddle, and so about
 * a player, whose look this is: the choices and their names, the colours,
 * which texture files a look stacks, how the Character screen lays them out,
 * the world's own Quiddles' way of choosing, and how a look saved by an older
 * version is read.
 *
 * Pure data (no Three.js, no DOM). The shapes are QuiddleModel.js; the face
 * that is drawn on the head when a look is first made (eyes, brows, mouth,
 * freckles, make-up) is QuiddleFace.js; the textures are painted by
 * tools/gen_mob_textures.mjs.
 *
 * A look is an object of small whole numbers, one for each key of
 * QUIDDLE_LOOKS (that many choices, from 0). It travels as it is — kept with
 * the player's name, sent to the other games — so **a choice keeps its number
 * for good: add new ones at the end of a list, never in the middle.**
 */

// ── The choices ─────────────────────────────────────────────────────────────

/** A slider: so many steps, the middle one the model as it is drawn. */
export const SLIDER_STEPS = 9;
export const SLIDER_MID = 4;
const STEPS = Array.from({ length: SLIDER_STEPS }, (_, i) => String(i - SLIDER_MID));

/**
 * The name of every choice there is, key by key. The order of the keys is the
 * order `randomQuiddleLook` chooses them in (what the world's Quiddles wear
 * may depend on the sex chosen first).
 */
export const QUIDDLE_NAMES = {
    // The body.
    sex: ['Male', 'Female'],
    build: ['Slight', 'Medium', 'Broad'],
    arms: ['Lean', 'Medium', 'Heavy'],
    legs: ['Lean', 'Medium', 'Heavy'],
    height: ['Short', 'Shorter', 'Middling', 'Taller', 'Tall'],
    head: ['Smaller', 'Middling', 'Bigger'],
    // The face.
    faceShape: ['Oval', 'Round', 'Long', 'Square', 'Heart', 'Diamond', 'Pear', 'Chubby', 'Narrow', 'Wide', 'Strong chin', 'Soft'],
    skin: ['Fair', 'Light', 'Light tan', 'Tan', 'Brown', 'Dark brown', 'Deep brown', 'Darkest', 'Porcelain', 'Olive', 'Bronze', 'Deep', 'Mint', 'Sky', 'Lilac', 'Stone'],
    mark: ['None', 'Freckles', 'Rosy cheeks', 'Mole', 'Beauty mark', 'Forehead lines', 'Laugh lines', 'Eye bags', 'Dimples', 'Brow scar', 'Cheek scar', 'Plaster', 'Sunburn', 'Whiskers', 'Face paint', 'Blushing'],
    makeup: ['None', 'Eyeshadow', 'Winged liner', 'Blush', 'Shadow and liner', 'Smoky eyes', 'Sparkle'],
    makeupColor: null,   // a colour: QUIDDLE_COLOURS
    eyeType: ['Round', 'Almond', 'Big', 'Small', 'Narrow', 'Sleepy', 'Wide', 'Droopy', 'Upturned', 'Cat', 'Sparkly', 'Dot', 'Button', 'Happy', 'Closed', 'Wink', 'Fierce', 'Worried', 'Lashes', 'Bold liner', 'Starry', 'Hearts', 'Dizzy', 'Glow'],
    eyeColor: null,
    eyeSize: STEPS, eyeSpace: STEPS, eyeY: STEPS, eyeTilt: STEPS,
    browType: ['Natural', 'Thin', 'Thick', 'Arched', 'Straight', 'Angled', 'Worried', 'Cross', 'Bushy', 'Short', 'Long', 'Rounded', 'Tapered', 'Unibrow', 'Dots', 'Block', 'Feathered', 'Split', 'High arch', 'None'],
    browColor: null,
    browSize: STEPS, browSpace: STEPS, browY: STEPS, browTilt: STEPS,
    noseType: ['Button', 'Small', 'Straight', 'Pointed', 'Round', 'Wide', 'Narrow', 'Long', 'Upturned', 'Roman', 'Flat', 'Big', 'Hawk', 'Snub'],
    noseSize: STEPS, noseY: STEPS,
    mouthType: ['Smile', 'Grin', 'Big grin', 'Neutral', 'Smirk', 'Frown', 'Open', 'Little o', 'Tongue out', 'Cat', 'Pout', 'Laugh', 'Gritted', 'Buck teeth', 'Fangs', 'Wavy', 'Flat', 'Toothy', 'Gap tooth', 'Surprised', 'Sad', 'Smug', 'Full lips', 'Thin lips'],
    lipColor: null,
    mouthSize: STEPS, mouthY: STEPS,
    earType: ['Normal', 'Small', 'Large', 'Pointed', 'Elf', 'Sticking out', 'Round', 'Long lobes'],
    earSize: STEPS,
    // Hair.
    hair: ['Short', 'Long', 'Cropped', 'Bun', 'Ponytail', 'Bob', 'Curly', 'Spiky', 'Bald', 'Buzz cut', 'Side part', 'Slicked back', 'Mohawk', 'Afro', 'Pigtails',
        'Braid', 'Space buns', 'Top knot', 'Pixie', 'Wavy', 'Mullet', 'Bowl cut', 'Curtains', 'Bangs', 'Receding', 'Thinning', 'Locs', 'Cornrows', 'Long curls', 'Messy'],
    hairColor: null,
    beard: ['None', 'Stubble', 'Full', 'Short boxed', 'Goatee', 'Chin strap', 'Mutton chops', 'Long', 'Forked', 'Soul patch', 'Heavy stubble'],
    moustache: ['None', 'Classic', 'Handlebar', 'Walrus', 'Pencil', 'Horseshoe', 'Chevron', 'Fu Manchu', 'Curled'],
    // What is worn.
    top: ['T-shirt', 'Shirt', 'Jumper', 'Tunic', 'Waistcoat', 'Blouse', 'Polo', 'Tank top', 'Long-sleeve tee', 'Striped tee', 'Hoodie', 'Turtleneck', 'Plaid shirt', 'Sweater vest', 'Jersey', 'Wrap top'],
    topColor: null,
    outer: ['None', 'Bomber jacket', 'Denim jacket', 'Leather jacket', 'Trench coat', 'Zip hoodie', 'Cardigan', 'Blazer', 'Puffer vest', 'Puffer jacket', 'Raincoat', 'Lab coat', 'Poncho', 'Robe', 'Apron'],
    outerColor: null,
    bottom: ['Trousers', 'Shorts', 'Skirt', 'Long skirt', 'Overalls', 'Jeans', 'Joggers', 'Cargo trousers', 'Cargo shorts', 'Leggings', 'Kilt', 'Mini skirt'],
    bottomColor: null,
    shoes: ['Boots', 'Shoes', 'Sandals', 'Sneakers', 'High-tops', 'Tall boots', 'Rain boots', 'Loafers', 'Slippers', 'Barefoot'],
    shoeColor: null,
    gloves: ['None', 'Work gloves', 'Fingerless', 'Long gloves', 'Mittens', 'Rubber gloves', 'Knit gloves', 'Gauntlets'],
    gloveColor: null,
    hat: ['None', 'Straw hat', 'Cap', 'Beanie', 'Top hat', 'Cowboy hat', 'Wizard hat', 'Crown', 'Beret', 'Bowler', 'Bucket hat', 'Headband', 'Bandana', "Chef's hat",
        'Viking helmet', 'Party hat', 'Flat cap', 'Sun hat', 'Hard hat', 'Graduation cap', 'Backwards cap', 'Flower crown', 'Bunny ears', 'Cat ears'],
    hatColor: null,
    glasses: ['None', 'Round glasses', 'Rectangular glasses', 'Thick frames', 'Cat-eye glasses', 'Reading glasses', 'Aviators', 'Round shades', 'Wayfarers', 'Sport shades',
        'Monocle', 'Eye patch', 'Goggles', 'Star glasses', 'Heart glasses', 'Face mask', 'Bandana mask', 'Masquerade mask', 'Clown nose'],
    glassesColor: null,
    neck: ['None', 'Tie', 'Bow tie', 'Scarf', 'Beads', 'Pendant', 'Neckerchief', 'Choker', 'Medal', 'Flower lei', 'Pearls'],
    neckColor: null,
    back: ['None', 'Backpack', 'Cape', 'Cloak', 'Quiver', 'Fairy wings', 'Angel wings', 'Bat wings', 'Satchel', 'Guitar', 'Sword', 'Jetpack', 'Turtle shell'],
    backColor: null,
};

/**
 * The colours there are to choose from, and their names. Skin, hair, cloth and
 * leather are painted once, in grey, and dyed the chosen colour when a look is
 * first drawn (MobModels: a layer with a `tint`); eyes, brows, lips and
 * make-up are drawn in theirs (QuiddleFace).
 */
export const QUIDDLE_COLOURS = {
    skin: ['#f6d4b8', '#edc19e', '#dfab82', '#c98e63', '#ab7049', '#8b5737', '#6c4028', '#4f2e1d',
        '#fbe6d6', '#c4a47e', '#9a6a3e', '#3b2216', '#a8d8b0', '#a9c8ec', '#c7b2e3', '#a7a7ab'],
    eyes: ['#6b4423', '#8a6a2e', '#3f8a4c', '#3a78c4', '#7c8a96', '#b47a1e', '#1e1715', '#8fc3e8', '#7a52b8', '#b8302e', '#d9a521', '#2a9a96'],
    hair: ['#2b211c', '#4b3122', '#6f4729', '#9b6c40', '#d8b266', '#ece0bf', '#9a4423', '#c9652a', '#9d9b97', '#e9e7e3', '#4366b2', '#c86b9f',
        '#141110', '#d68f5e', '#c9c7c3', '#a5262b', '#3f8f4f', '#7a4fa8', '#2d8f8c', '#e07b2a'],
    cloth: ['#ebe3cf', '#f4f2ed', '#8e9094', '#45484e', '#7b5333', '#b58b5b', '#a8382f', '#d07b2c', '#cfa63a', '#55803c', '#2f7a74', '#6fa5d6', '#2f5d9b', '#27385f', '#6d4a8f', '#d98ba7',
        '#232326', '#6b2430', '#6f6b34', '#9ac24a', '#b49ad8', '#d8c7a4', '#e8c93a', '#b03a85'],
    leather: ['#4b3121', '#7b4f2e', '#b08055', '#2a2522', '#77787b', '#e8e3da', '#9d3a30', '#3a5b8d', '#6a2430', '#5d6136', '#d98ba7', '#27385f'],
    frame: ['#1d1a1a', '#6e4529', '#c9a24a', '#b8bcc2', '#b23a32', '#2f5d9b', '#efece6', '#e58fb4', '#4f8a43', '#6d4a8f'],
    lips: ['#c97b72', '#c99482', '#e07a9a', '#c2456a', '#b8242e', '#7a1a24', '#e66d55', '#7a3058', '#9c2c5c', '#2a1c1e'],
    makeup: ['#e58fb4', '#c96f8a', '#ef8a6a', '#f2b08a', '#d6ac4a', '#a8703f', '#6e4a35', '#8a5ab8', '#4a78c8', '#4f9a5f', '#7c7f86', '#222024'],
};
export const QUIDDLE_COLOUR_NAMES = {
    skin: QUIDDLE_NAMES.skin,
    eyes: ['Brown', 'Hazel', 'Green', 'Blue', 'Grey', 'Amber', 'Black', 'Ice', 'Violet', 'Red', 'Gold', 'Teal'],
    hair: ['Black', 'Dark brown', 'Brown', 'Light brown', 'Blonde', 'Platinum', 'Auburn', 'Ginger', 'Grey', 'White', 'Blue', 'Pink',
        'Jet', 'Strawberry', 'Silver', 'Red', 'Green', 'Purple', 'Teal', 'Orange'],
    cloth: ['Cream', 'White', 'Grey', 'Charcoal', 'Brown', 'Tan', 'Red', 'Orange', 'Mustard', 'Green', 'Teal', 'Sky', 'Blue', 'Navy', 'Purple', 'Pink',
        'Black', 'Maroon', 'Olive', 'Lime', 'Lavender', 'Beige', 'Yellow', 'Magenta'],
    leather: ['Dark brown', 'Brown', 'Tan', 'Black', 'Grey', 'White', 'Red', 'Blue', 'Burgundy', 'Olive', 'Pink', 'Navy'],
    frame: ['Black', 'Tortoiseshell', 'Gold', 'Silver', 'Red', 'Blue', 'White', 'Pink', 'Green', 'Purple'],
    lips: ['Natural', 'Nude', 'Pink', 'Rose', 'Red', 'Deep red', 'Coral', 'Plum', 'Berry', 'Black'],
    makeup: ['Pink', 'Rose', 'Coral', 'Peach', 'Gold', 'Bronze', 'Brown', 'Purple', 'Blue', 'Green', 'Grey', 'Black'],
};
/** Which palette each colour key chooses from. */
export const COLOUR_OF = {
    skin: 'skin', makeupColor: 'makeup', eyeColor: 'eyes', browColor: 'hair', lipColor: 'lips', hairColor: 'hair',
    topColor: 'cloth', outerColor: 'cloth', bottomColor: 'cloth', shoeColor: 'leather', gloveColor: 'cloth',
    hatColor: 'cloth', glassesColor: 'frame', neckColor: 'cloth', backColor: 'cloth',
};

/** What can be chosen: key → how many choices. */
export const QUIDDLE_LOOKS = Object.fromEntries(Object.entries(QUIDDLE_NAMES).map(([k, names]) =>
    [k, names ? names.length : QUIDDLE_COLOURS[COLOUR_OF[k]].length]));

/** What a slider says, for the Character screen. */
export const SLIDERS = {
    eyeSize: 'Size', eyeSpace: 'Spacing', eyeY: 'Height', eyeTilt: 'Tilt',
    browSize: 'Size', browSpace: 'Spacing', browY: 'Height', browTilt: 'Tilt',
    noseSize: 'Size', noseY: 'Height', mouthSize: 'Size', mouthY: 'Height', earSize: 'Size',
};
/** A slider's setting as −1 … 1 (its middle 0). */
export const slider = (v, key) => ((v?.[key] ?? SLIDER_MID) - SLIDER_MID) / SLIDER_MID;

/** The look a new player starts with: a green tunic, tan trousers, brown boots. */
export const DEFAULT_LOOK = {
    sex: 0, build: 1, arms: 1, legs: 1, height: 2, head: 1,
    faceShape: 0, skin: 2, mark: 0, makeup: 0, makeupColor: 0,
    eyeType: 0, eyeColor: 0, eyeSize: SLIDER_MID, eyeSpace: SLIDER_MID, eyeY: SLIDER_MID, eyeTilt: SLIDER_MID,
    browType: 0, browColor: 2, browSize: SLIDER_MID, browSpace: SLIDER_MID, browY: SLIDER_MID, browTilt: SLIDER_MID,
    noseType: 0, noseSize: SLIDER_MID, noseY: SLIDER_MID,
    mouthType: 0, lipColor: 0, mouthSize: SLIDER_MID, mouthY: SLIDER_MID,
    earType: 0, earSize: SLIDER_MID,
    hair: 0, hairColor: 2, beard: 0, moustache: 0,
    top: 3, topColor: 9, outer: 0, outerColor: 5, bottom: 0, bottomColor: 5, shoes: 0, shoeColor: 0,
    gloves: 0, gloveColor: 4, hat: 0, hatColor: 8, glasses: 0, glassesColor: 0, neck: 0, neckColor: 6, back: 0, backColor: 4,
};

// ── Which garments are which ────────────────────────────────────────────────

/** The hats a head of hair is flattened under: every one (a hat sits on hair pressed flat). */
export const COVERING_HATS = QUIDDLE_NAMES.hat.map((_, i) => i).filter(i => i > 0);

/** Which garments have a second, undyed layer (`…_d`): buttons, a belt, the shirt under a waistcoat, soles. */
export const QUIDDLE_DETAIL = {
    top: [false, true, false, true, true, true, true, false, false, true, true, false, true, true, true, true],
    bottom: [true, true, false, false, true, true, true, true, true, false, true, false],
    shoes: [true, true, true, true, true, true, true, true, true, false],
    outer: [false, true, true, true, true, true, true, true, true, true, true, true, false, true, false],
    gloves: [false, false, false, false, false, false, false, true],
    hat: [false, false, false, false, false, true, true, true, false, false, false, false, false, false, true, true, false, true, true, true, false, true, true, true],
    glasses: [false, false, false, false, false, false, true, true, true, true, true, true, true, true, true, false, false, true, true],
    neck: [false, true, false, false, true, true, false, true, true, true, true],
    back: [false, true, false, true, true, true, false, false, true, true, true, true, true],
};
/** Outerwear with sleeves (a top's cuffs and a jumper's ribbed ones are inside them). */
export const SLEEVED_OUTER = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 13];
/** Outerwear that reaches below the hips: a top's belt and hem, and a tunic's skirt, are under it. */
export const LONG_OUTER = [4, 10, 11, 13];
/** Glasses that have arms going back to the ears. */
export const TEMPLES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14];

const MAN = { sex: 0 }, WOMAN = { sex: 1 };
const each = (list, need) => Object.fromEntries(list.map(i => [i, need]));
/**
 * What goes with which gender: hair, beards and moustaches, skirts and blouses,
 * make-up and lipstick, a choker and pearls, a crown of flowers. The world's
 * Quiddles keep to these, and so do "Surprise me" and the Character screen's
 * Shuffle; a player choosing for themselves need not (PlayerModel).
 */
export const QUIDDLE_ONLY = {
    hair: { ...each([1, 3, 4, 5, 14, 15, 16, 18, 19, 23, 28], WOMAN), ...each([2, 7, 8, 9, 10, 11, 12, 20, 24, 25], MAN) },
    beard: each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], MAN),
    moustache: each([1, 2, 3, 4, 5, 6, 7, 8], MAN),
    top: each([5, 15], WOMAN),
    bottom: each([2, 3, 11], WOMAN),
    makeup: each([1, 2, 3, 4, 5, 6], WOMAN),
    lipColor: each([1, 2, 3, 4, 5, 6, 7, 8, 9], WOMAN),
    neck: each([7, 10], WOMAN),
    hat: each([21], WOMAN),
};

// ── Hair ────────────────────────────────────────────────────────────────────

/**
 * Each head of hair (by number): the mass it is drawn with over the skull
 * (QuiddleModel: HAIR_MASS), and the flatter one under a hat; the file its
 * mass is painted in, if not the mass's own (`paint`, `hatPaint`); and
 * whether it has pieces of its own (a quiff, a fringe, a bun, braids, spikes),
 * painted in a file of its own. Bald has none.
 */
export const HAIR_STYLES = [
    { mass: 'short', hat: 'underHat', pieces: true }, { mass: 'long', hat: 'longHat', pieces: true }, { mass: 'crop', hat: 'underHat' },
    { mass: 'up', hat: 'underHat', pieces: true }, { mass: 'up', hat: 'underHat', pieces: true }, { mass: 'bob', hat: 'bobHat', pieces: true },
    { mass: 'curly', hat: 'underHat' }, { mass: 'spiky', hat: 'underHat', pieces: true }, null,
    { mass: 'buzz', hat: 'buzz' }, { mass: 'sleek', hat: 'underHat', pieces: true }, { mass: 'slick', hat: 'underHat' },
    { mass: 'buzz', hat: 'buzz', paint: 'mohawk', pieces: true }, { mass: 'afro', hat: 'underHat' }, { mass: 'up', hat: 'underHat', pieces: true },
    { mass: 'up', hat: 'underHat', pieces: true }, { mass: 'up', hat: 'underHat', pieces: true }, { mass: 'up', hat: 'underHat', pieces: true },
    { mass: 'pixie', hat: 'underHat', pieces: true }, { mass: 'wavy', hat: 'longHat', pieces: true }, { mass: 'mullet', hat: 'mulletHat', pieces: true },
    { mass: 'bowl', hat: 'underHat', pieces: true }, { mass: 'curtains', hat: 'underHat', pieces: true }, { mass: 'long', hat: 'longHat', pieces: true },
    { mass: 'receding', hat: 'underHat' }, { mass: 'horseshoe', hat: 'horseshoe' }, { mass: 'up', hat: 'underHat', paint: 'locs', pieces: true },
    { mass: 'buzz', hat: 'buzz', paint: 'cornrows', hatPaint: 'cornrows' }, { mass: 'curlyLong', hat: 'longHat', pieces: true }, { mass: 'messy', hat: 'underHat', pieces: true },
];
/** Whether a look's hat flattens its hair. */
export const hatCovers = (v) => COVERING_HATS.includes(v.hat | 0);
/** The mass a look's hair is drawn with (null: bald), and the file it is painted in. */
export const hairMassOf = (v) => { const st = HAIR_STYLES[v.hair | 0]; return st ? (hatCovers(v) ? st.hat : st.mass) : null; };
export const hairPaintOf = (v) => { const st = HAIR_STYLES[v.hair | 0]; return st ? (hatCovers(v) ? (st.hatPaint ?? st.hat) : (st.paint ?? st.mass)) : null; };
/** Every file a mass is painted in. */
export const HAIR_PAINTS = [...new Set(HAIR_STYLES.filter(Boolean).flatMap(st => [st.paint ?? st.mass, st.hatPaint ?? st.hat]))];

// ── The texture layers of a look ────────────────────────────────────────────

const pick = (list, i) => list[Math.max(0, Math.min(list.length - 1, i | 0))];
/** Every texture file a Quiddle can be drawn with. */
export function quiddleFiles() {
    const all = ['quiddle_skin'];
    const L = QUIDDLE_LOOKS;
    for (const p of HAIR_PAINTS) all.push(`quiddle_mass_${p}`);
    HAIR_STYLES.forEach((st, i) => { if (st?.pieces) all.push(`quiddle_hair_${i + 1}`); });
    for (let i = 1; i < L.beard; i++) all.push(`quiddle_beard_${i}`);
    for (let i = 1; i < L.moustache; i++) all.push(`quiddle_tache_${i}`);
    const kinds = { top: 0, bottom: 0, shoes: 0, outer: 1, gloves: 1, hat: 1, glasses: 1, neck: 1, back: 1 };
    for (const [k, from] of Object.entries(kinds)) {
        for (let i = from; i < L[k]; i++) {
            if (k === 'shoes' && i === 9) continue;   // barefoot
            all.push(`quiddle_${k}_${i + 1 - from}`);
            if (QUIDDLE_DETAIL[k][i]) all.push(`quiddle_${k}_${i + 1 - from}_d`);
        }
    }
    return all;
}

/**
 * The layers of a look, bottom first: the skin, then (MobModels: `face`) the
 * face drawn on it, then the clothes — trousers under the top, overalls over
 * it, a coat over both, gloves and shoes — what is worn at the neck and on the
 * back, a beard, the hair, a hat, and glasses. Hair and beard are dyed the
 * hair's colour, each garment its own; `…_d` is what of a garment is not dyed.
 */
export function quiddleLayers(v) {
    const C = QUIDDLE_COLOURS, cloth = (k) => pick(C.cloth, v[k]);
    const hair = pick(C.hair, v.hairColor);
    const garment = (k, colour, from = 0) => {
        const i = v[k] | 0, out = [];
        if (i < from) return out;
        out.push({ name: `quiddle_${k}_${i + 1 - from}`, tint: colour });
        if (QUIDDLE_DETAIL[k][i]) out.push(`quiddle_${k}_${i + 1 - from}_d`);
        return out;
    };
    const L = [{ name: 'quiddle_skin', tint: pick(C.skin, v.skin), face: true }];
    const over = v.bottom === 4, bottom = garment('bottom', cloth('bottomColor'));
    if (!over) L.push(...bottom);
    L.push(...garment('top', cloth('topColor')));
    if (over) L.push(...bottom);
    L.push(...garment('gloves', cloth('gloveColor'), 1));
    L.push(...garment('outer', cloth('outerColor'), 1));
    if (v.shoes !== 9) L.push(...garment('shoes', pick(C.leather, v.shoeColor)));
    L.push(...garment('neck', cloth('neckColor'), 1));
    L.push(...garment('back', cloth('backColor'), 1));
    if (v.beard > 0) L.push({ name: `quiddle_beard_${v.beard}`, tint: hair });
    if (v.moustache > 0) L.push({ name: `quiddle_tache_${v.moustache}`, tint: hair });
    const paint = hairPaintOf(v);
    if (paint) L.push({ name: `quiddle_mass_${paint}`, tint: hair });
    if (HAIR_STYLES[v.hair | 0]?.pieces) L.push({ name: `quiddle_hair_${(v.hair | 0) + 1}`, tint: hair });
    L.push(...garment('hat', cloth('hatColor'), 1));
    L.push(...garment('glasses', pick(C.frame, v.glassesColor), 1));
    return L;
}

// ── Looks saved by older versions ───────────────────────────────────────────

/**
 * A look saved by an older version, in the choices there are now.
 *
 * - From before the Quiddle was remade (it has an `outfit`, and no `top`):
 *   each old outfit as the top, bottom and shoes it was, in its colours; the
 *   straw hat and the beard, which were heads of hair, as a hat and a beard;
 *   skin, eyes and hair colour to the nearest of the new ones.
 * - From before the Character screen was a full editor (it has `eyes`, the
 *   eye colour, and no `eyeColor`): the eye colour where it is now; brows the
 *   colour of the hair; a moustache, which was a beard, as a moustache (and a
 *   full beard as a beard and a moustache).
 *
 * Anything else is left as it is; a look already in the new choices is
 * returned unchanged (the same object).
 */
export function upgradeQuiddleLook(raw) {
    if (!raw || typeof raw !== 'object') return raw;
    let v = raw;
    if (v.outfit !== undefined && v.top === undefined) {
        v = { ...v };
        const OUTFIT = [
            { top: 3, topColor: 9, bottom: 0, bottomColor: 4, shoes: 0, shoeColor: 0 },    // tunic, belted, brown trousers, boots
            { top: 1, topColor: 0, bottom: 4, bottomColor: 12, shoes: 1, shoeColor: 0 },   // blue overalls over a cream shirt
            { top: 5, topColor: 14, bottom: 3, bottomColor: 14, shoes: 1, shoeColor: 3 },  // a dress
            { top: 4, topColor: 4, bottom: 0, bottomColor: 3, shoes: 1, shoeColor: 3 },    // a waistcoat
            { top: 5, topColor: 0, bottom: 2, bottomColor: 12, shoes: 1, shoeColor: 1 },   // blouse and skirt
            { top: 2, topColor: 7, bottom: 0, bottomColor: 13, shoes: 0, shoeColor: 1 },   // a jumper, and boots
        ];
        Object.assign(v, OUTFIT[raw.outfit | 0] ?? OUTFIT[0]);
        delete v.outfit;
        const hair = raw.hair | 0;
        v.hair = [0, 1, 0, 2, 3, 0][hair] ?? 0;
        v.hat = hair === 2 ? 1 : 0;
        v.hatColor = 8;
        v.beard = hair === 5 ? 3 : 0;
        v.hairColor = [2, 4, 0, 6, 8][raw.hairColor | 0] ?? 2;
        v.skin = [0, 2, 3, 5, 6][raw.skin | 0] ?? 2;
        v.eyes = [0, 3, 2][raw.eyes | 0] ?? 0;
    }
    if (v.eyes !== undefined && v.eyeColor === undefined) {
        if (v === raw) v = { ...v };
        v.eyeColor = v.eyes | 0;
        delete v.eyes;
        if (v.browColor === undefined) v.browColor = v.hairColor ?? DEFAULT_LOOK.browColor;
        const beard = v.beard | 0;
        if (beard === 2) { v.beard = 0; v.moustache = 1; }
        else if (beard === 3) { v.beard = 2; v.moustache = 1; }
    }
    return v;
}

// ── The world's own Quiddles ────────────────────────────────────────────────

/** Whether choice `i` of `name` goes with the look so far (QUIDDLE_ONLY). */
export function lookAllowed(name, i, v) {
    const need = QUIDDLE_ONLY[name]?.[i];
    if (!need) return true;
    for (const k in need) if ((v?.[k] ?? 0) !== need[k]) return false;
    return true;
}

// ── Dressed for where they live ─────────────────────────────────────────────
// What the world's Quiddles wear depends on the country they come into the
// world in (the user, 2026-12-02): coats, beanies, scarves and mittens in the
// snow; light clothes, sandals and wide hats in the desert; vests, shorts and
// leis in the jungle; raincoats and rain boots in the swamp; beachwear on the
// shore; hard hats and work gloves among the volcanoes. Each kind of country
// is a list of what may be worn (choices by number, as QUIDDLE_NAMES has
// them), how likely the extras are, and the dyes it is worn in; a biome not
// named goes by its climate, and temperate country wears anything.
const DRESS = {
    cold: {
        top: [2, 2, 10, 11, 8, 12], outer: [9, 9, 8, 4, 6, 3], outerP: 0.85,
        bottomM: [0, 5, 7, 0], bottomF: [0, 5, 9, 3, 7], shoes: [0, 0, 5, 5],
        gloves: [4, 6, 6, 1], glovesP: 0.6, hat: [3, 3, 3, 16, 10], hatP: 0.75, neck: [3, 3, 3], neckP: 0.7,
        dye: [2, 3, 4, 6, 9, 12, 13, 16, 17, 18, 0],
    },
    cool: {
        top: [12, 12, 2, 13, 8, 11, 1], outer: [6, 3, 2, 8, 4], outerP: 0.45,
        bottomM: [5, 0, 7, 4], bottomF: [5, 0, 3, 9], shoes: [0, 0, 5, 1],
        gloves: [1, 6], glovesP: 0.15, hat: [3, 16, 2, 10], hatP: 0.45, neck: [3, 6], neckP: 0.25,
        dye: [3, 4, 5, 6, 9, 13, 17, 18, 2, 0],
    },
    hot: {
        top: [0, 7, 3, 1, 6, 0, 9], outer: [12, 13], outerP: 0.15,
        bottomM: [1, 8, 0, 7], bottomF: [3, 2, 1, 0, 8], shoes: [2, 2, 2, 1, 0, 9],
        gloves: [], glovesP: 0, hat: [17, 1, 5, 12, 10, 1], hatP: 0.7, neck: [6, 4], neckP: 0.25,
        glasses: [7, 8, 9], glassesP: 0.3, dye: [0, 1, 5, 21, 7, 8, 22, 6, 4, 11],
    },
    tropical: {
        top: [7, 0, 0, 9, 1, 6], outer: [10], outerP: 0.08,
        bottomM: [1, 8, 1, 6], bottomF: [1, 2, 3, 8, 11], shoes: [2, 2, 9, 3],
        gloves: [], glovesP: 0, hat: [10, 17, 12, 1], hatP: 0.4, neck: [9, 4, 9], neckP: 0.35,
        glasses: [7, 8], glassesP: 0.15, dye: [9, 10, 19, 22, 7, 15, 11, 1, 6, 18],
    },
    wet: {
        top: [1, 12, 8, 2, 10], outer: [10, 10, 10, 6], outerP: 0.6,
        bottomM: [0, 5, 4, 7], bottomF: [0, 5, 3, 9], shoes: [6, 6, 6, 0],
        gloves: [5, 1], glovesP: 0.1, hat: [10, 16, 3], hatP: 0.4, neck: [3], neckP: 0.15,
        dye: [8, 22, 9, 18, 13, 12, 3, 4, 10],
    },
    shore: {
        top: [7, 0, 9, 1, 0], outer: [], outerP: 0,
        bottomM: [1, 8, 1], bottomF: [1, 2, 8, 11], shoes: [2, 9, 2, 3],
        gloves: [], glovesP: 0, hat: [17, 1, 10, 2, 20], hatP: 0.5, neck: [4, 9], neckP: 0.2,
        glasses: [7, 8, 9], glassesP: 0.35, dye: [1, 11, 12, 10, 22, 7, 6, 15, 0],
    },
    work: {
        top: [1, 12, 0, 8], outer: [14, 3, 8], outerP: 0.4,
        bottomM: [4, 7, 0], bottomF: [4, 7, 0], shoes: [0, 0, 5],
        gloves: [1, 1, 7], glovesP: 0.6, hat: [18, 18, 16, 12], hatP: 0.6, neck: [6], neckP: 0.2,
        glasses: [12], glassesP: 0.35, dye: [3, 4, 16, 2, 7, 18],
    },
};
/** Which kind of country each biome is, for what is worn there (DRESS). */
export const PLACE_DRESS = {
    SNOWY_PLAINS: 'cold', SNOWY_TAIGA: 'cold', TUNDRA: 'cold', COLD_HIGHLANDS: 'cold', SNOWY_PEAKS: 'cold',
    FROZEN_RIVER: 'cold', FROZEN_OCEAN: 'cold', SNOWY_BEACH: 'cold', COLD_DESERT: 'cold',
    TAIGA: 'cool', HEATHLAND: 'cool', STONY_PEAKS: 'cool', STEPPE: 'cool',
    DESERT: 'hot', BADLANDS: 'hot', SALT_FLATS: 'hot', ROCKY_DESERT: 'hot', SAVANNA: 'hot', SCRUBLAND: 'hot', WARM_HIGHLANDS: 'hot',
    JUNGLE: 'tropical', CLOUD_FOREST: 'tropical', WARM_OCEAN: 'tropical',
    SWAMP: 'wet', FERN_FOREST: 'wet', TIDAL_FLATS: 'wet',
    BEACH: 'shore', STONY_SHORE: 'shore', OCEAN: 'shore', DEEP_OCEAN: 'shore',
    VOLCANIC_FIELDS: 'work',
};

/** The kind of country `place` ({ biome, temp, humidity }) dresses for, or null: anything goes. */
export function dressFor(place) {
    if (!place) return null;
    const named = PLACE_DRESS[place.biome];
    if (named) return named;
    const t = place.temp ?? 0.5, h = place.humidity ?? 0.5;
    return t < 0.2 ? 'cold' : t > 0.75 && h > 0.6 ? 'tropical' : t > 0.72 && h < 0.35 ? 'hot' : null;
}

/** Dress the look `v` for `place` (see DRESS), keeping to QUIDDLE_ONLY. */
function dress(v, place, rnd) {
    const D = DRESS[dressFor(place)];
    if (!D) return;
    const one = (list) => list[Math.floor(rnd() * list.length) % list.length];
    const pick = (key, list) => {
        const ok = list.filter(i => lookAllowed(key, i, v));
        return ok.length ? one(ok) : 0;
    };
    v.top = pick('top', D.top) || v.top;
    v.outer = D.outer.length && rnd() < D.outerP ? one(D.outer) : 0;
    v.bottom = pick('bottom', v.sex ? D.bottomF : D.bottomM);
    v.shoes = pick('shoes', D.shoes);
    v.gloves = D.gloves.length && rnd() < D.glovesP ? one(D.gloves) : 0;
    v.hat = rnd() < D.hatP ? pick('hat', D.hat) : 0;
    v.neck = D.neck.length && rnd() < D.neckP ? pick('neck', D.neck) : 0;
    if (D.glasses && rnd() < D.glassesP) v.glasses = one(D.glasses);
    for (const k of ['topColor', 'bottomColor', 'outerColor', 'hatColor', 'neckColor', 'gloveColor']) v[k] = one(D.dye);
}

/**
 * A look for one of the world's Quiddles: any build and face, hair of a
 * natural colour (grey more likely on a beard), plain clothes in colours a
 * village would dye, faces and things worn that are everyday rather than for
 * fun — and keeping to QUIDDLE_ONLY. `free` (the player's "Surprise me")
 * lifts every limit but that one: any colour, any face, anything worn, so long
 * as it goes with the gender chosen. `fixed` keeps some choices as they are
 * (a Shuffle keeps the player's gender). `place` — { biome, temp, humidity }
 * where the Quiddle comes into the world — dresses it for that country (DRESS;
 * not with `free`).
 */
export function randomQuiddleLook(rnd = Math.random, free = false, fixed = null, place = null) {
    const v = {};
    const one = (list) => list[Math.floor(rnd() * list.length) % list.length];
    for (const [name, count] of Object.entries(QUIDDLE_LOOKS)) {
        if (fixed && name in fixed) { v[name] = fixed[name]; continue; }
        if (SLIDERS[name]) {
            // Sliders: near the middle, more often than not.
            const r = free ? (rnd() + rnd()) / 2 : (rnd() + rnd() + rnd()) / 3;
            v[name] = Math.max(0, Math.min(SLIDER_STEPS - 1, Math.round(r * (SLIDER_STEPS - 1))));
            continue;
        }
        const open = [];
        for (let i = 0; i < count; i++) if (lookAllowed(name, i, v)) open.push(i);
        v[name] = open.length ? one(open) : 0;
    }
    const chance = (p, value, otherwise = 0) => rnd() < p ? value : otherwise;
    if (free) {
        // Even a surprise is mostly a person: things that cover the face are now and then.
        v.glasses = chance(0.45, v.glasses);
        v.mark = chance(0.5, v.mark);
        v.makeup = chance(0.4, v.makeup);
        v.back = chance(0.5, v.back);
        v.browColor = chance(0.7, v.hairColor, v.browColor);
        return v;
    }
    const natural = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13];
    v.hairColor = one(natural);
    v.browColor = v.hairColor === 9 || v.hairColor === 5 ? 8 : v.hairColor;
    v.skin = one([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    v.eyeColor = one([0, 0, 1, 2, 3, 4, 5, 6]);
    v.eyeType = one([0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 18, 19]);
    v.browType = one([0, 0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 16, 18]);
    v.mouthType = one([0, 0, 0, 1, 2, 3, 4, 10, 16, 17, 21, 22, 23]);
    v.noseType = one([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13]);
    v.earType = one([0, 0, 0, 1, 2, 5, 6, 7]);
    v.mark = chance(0.35, one([1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 12]));
    v.lipColor = v.sex && rnd() < 0.3 ? one([1, 2, 3, 4, 6]) : 0;
    v.makeup = v.sex ? chance(0.25, one([1, 2, 3, 4])) : 0;
    v.makeupColor = one([0, 1, 2, 3, 5, 6]);
    const dye = [0, 0, 1, 2, 3, 4, 4, 5, 6, 8, 9, 10, 11, 12, 13, 16, 17, 18, 21];
    for (const k of ['topColor', 'bottomColor', 'hatColor', 'outerColor', 'neckColor', 'backColor', 'gloveColor']) v[k] = one(dye);
    v.shoeColor = one([0, 0, 1, 1, 2, 3]);
    v.hat = chance(0.4, one([1, 1, 2, 3, 3, 8, 9, 10, 11, 12, 16, 17]));
    v.beard = v.sex ? 0 : chance(0.45, one([1, 1, 2, 2, 3, 4, 5, 6, 7, 10]));
    v.moustache = v.sex ? 0 : chance(v.beard ? 0.6 : 0.2, one([1, 1, 2, 3, 4, 5, 6]));
    v.top = one(v.sex ? [0, 1, 2, 3, 5, 5, 6, 8, 9, 11, 12, 13, 15] : [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13]);
    v.bottom = v.sex ? one([0, 2, 3, 3, 4, 5, 6, 10]) : one([0, 0, 1, 4, 5, 5, 6, 7, 8]);
    v.shoes = one([0, 0, 1, 1, 2, 3, 5, 6, 7]);
    v.outer = chance(0.25, one([1, 2, 3, 4, 6, 7, 8, 9, 10, 12, 14]));
    v.gloves = chance(0.05, one([1, 4, 6]));
    v.glasses = chance(0.15, one([1, 2, 3, 4, 5, 6, 8]));
    v.glassesColor = one([0, 0, 1, 1, 2, 3]);
    v.neck = chance(0.15, one(v.sex ? [3, 3, 4, 5, 6, 7, 10] : [1, 3, 3, 4, 5, 6]));
    v.back = chance(0.08, one([1, 1, 4, 8]));
    if (place) dress(v, place, rnd);
    if (fixed) for (const k in fixed) v[k] = fixed[k];
    return v;
}

// ── The Character screen ────────────────────────────────────────────────────

/**
 * How the Character screen lays the choices out: a tab each, and in it groups
 * of picture tiles (`tiles`), colours (`colour`) or sliders (`sliders`).
 * `view` is how the figure is framed while the tab is open (Character.js):
 * `face` close up from the front, `side` close up from the side, `body`
 * whole, `upper` from the waist up, `back` from behind, `feet`, `hands`.
 * The test holds it to QUIDDLE_LOOKS: every key is on it, once.
 */
export const EDITOR = [
    { id: 'face', name: 'Face', view: 'face', groups: [
        { key: 'faceShape', label: 'Shape' }, { key: 'skin', kind: 'colour', label: 'Skin' },
        { key: 'mark', label: 'Details' },
        { key: 'makeup', label: 'Make-up' }, { key: 'makeupColor', kind: 'colour', label: 'Make-up colour' },
    ] },
    { id: 'hair', name: 'Hair', view: 'face3', groups: [{ key: 'hair', label: 'Style' }, { key: 'hairColor', kind: 'colour', label: 'Colour' }] },
    { id: 'eyes', name: 'Eyes', view: 'eyes', groups: [
        { key: 'eyeType', label: 'Eyes' }, { key: 'eyeColor', kind: 'colour', label: 'Colour' },
        { kind: 'sliders', keys: ['eyeSize', 'eyeSpace', 'eyeY', 'eyeTilt'] },
    ] },
    { id: 'brows', name: 'Brows', view: 'eyes', groups: [
        { key: 'browType', label: 'Eyebrows' }, { key: 'browColor', kind: 'colour', label: 'Colour' },
        { kind: 'sliders', keys: ['browSize', 'browSpace', 'browY', 'browTilt'] },
    ] },
    { id: 'nose', name: 'Nose', view: 'face3', groups: [{ key: 'noseType', label: 'Nose' }, { kind: 'sliders', keys: ['noseSize', 'noseY'] }] },
    { id: 'mouth', name: 'Mouth', view: 'face', groups: [
        { key: 'mouthType', label: 'Mouth' }, { key: 'lipColor', kind: 'colour', label: 'Lips' },
        { kind: 'sliders', keys: ['mouthSize', 'mouthY'] },
    ] },
    { id: 'ears', name: 'Ears', view: 'side', groups: [{ key: 'earType', label: 'Ears' }, { kind: 'sliders', keys: ['earSize'] }] },
    { id: 'facialHair', name: 'Facial hair', view: 'face3', groups: [{ key: 'beard', label: 'Beard' }, { key: 'moustache', label: 'Moustache' }] },
    { id: 'body', name: 'Body', view: 'body', groups: [
        { key: 'sex', label: 'Gender' }, { key: 'build', label: 'Build' }, { key: 'height', label: 'Height' },
        { key: 'arms', label: 'Arms' }, { key: 'legs', label: 'Legs' }, { key: 'head', label: 'Head' },
    ] },
    { id: 'top', name: 'Top', view: 'upper', groups: [{ key: 'top', label: 'Top' }, { key: 'topColor', kind: 'colour', label: 'Colour' }] },
    { id: 'outer', name: 'Outerwear', view: 'body', groups: [{ key: 'outer', label: 'Outerwear' }, { key: 'outerColor', kind: 'colour', label: 'Colour' }] },
    { id: 'bottom', name: 'Bottoms', view: 'legs', groups: [{ key: 'bottom', label: 'Bottoms' }, { key: 'bottomColor', kind: 'colour', label: 'Colour' }] },
    { id: 'shoes', name: 'Shoes', view: 'feet', groups: [{ key: 'shoes', label: 'Shoes' }, { key: 'shoeColor', kind: 'colour', label: 'Colour' }] },
    { id: 'gloves', name: 'Gloves', view: 'hands', groups: [{ key: 'gloves', label: 'Gloves' }, { key: 'gloveColor', kind: 'colour', label: 'Colour' }] },
    { id: 'hat', name: 'Hats', view: 'face3', groups: [{ key: 'hat', label: 'Hat' }, { key: 'hatColor', kind: 'colour', label: 'Colour' }] },
    { id: 'glasses', name: 'Face wear', view: 'face', groups: [{ key: 'glasses', label: 'Face wear' }, { key: 'glassesColor', kind: 'colour', label: 'Colour' }] },
    { id: 'neck', name: 'Neckwear', view: 'upper', groups: [{ key: 'neck', label: 'Neckwear' }, { key: 'neckColor', kind: 'colour', label: 'Colour' }] },
    { id: 'back', name: 'Back', view: 'back', groups: [{ key: 'back', label: 'Back' }, { key: 'backColor', kind: 'colour', label: 'Colour' }] },
];

/** Which choices' pictures are drawn from the face's own parts (QuiddleFace), rather than rendered beforehand. */
export const DRAWN_TILES = new Set(['eyeType', 'browType', 'mouthType', 'mark', 'makeup']);

/**
 * How the pictures of the choices that are shapes are made (tools/gen_quiddle_icons.mjs,
 * through the game's own renderer): for each key, the look each choice is shown on
 * and how it is framed — the camera looks at `at` (blocks; the figure stands at the
 * origin facing +z) from `dist` away, `turn` round from the front and `pitch` up.
 * They are drawn ICON_CELL square, ICON_COLS to a row, on a sheet a key:
 * data/textures/UI/quiddle/<key>.png. The face's own parts are drawn by the Character
 * screen instead (DRAWN_TILES), in the look's own colours.
 */
export const ICON_CELL = 128, ICON_COLS = 8;
const ICON_LOOK = { ...DEFAULT_LOOK, skin: 2, hair: 0, hairColor: 2, browColor: 2, top: 1, topColor: 0, bottom: 0, bottomColor: 2, shoes: 1, shoeColor: 1 };
const BALD = { ...ICON_LOOK, hair: 9, hairColor: 1 };
const VIEW = {
    face: { at: [0, 1.6, 0], dist: 1.4, turn: 0.15 },
    face3: { at: [0, 1.62, 0], dist: 1.75, turn: 0.55 },
    hat: { at: [0, 1.76, 0], dist: 2.25, turn: 0.45, pitch: 0.1 },
    nose: { at: [0, 1.55, 0.1], dist: 0.95, turn: 1.25 },
    side: { at: [0, 1.57, 0], dist: 1.3, turn: 1.4 },
    mouth: { at: [0, 1.5, 0.05], dist: 1.25, turn: 0.35 },
    body: { at: [0, 0.95, 0], dist: 4.7, turn: 0.35, pitch: 0.06 },
    upper: { at: [0, 1.3, 0], dist: 2.5, turn: 0.3, pitch: 0.05 },
    neck: { at: [0, 1.36, 0.05], dist: 1.6, turn: 0.2, pitch: 0.05 },
    legs: { at: [0, 0.52, 0], dist: 3.5, turn: 0.35, pitch: 0.06 },
    feet: { at: [0, 0.12, 0.06], dist: 1.45, turn: 0.75, pitch: 0.35 },
    hands: { at: [0.27, 0.74, 0.02], dist: 1.05, turn: 1.05, pitch: 0.12 },
    back: { at: [0, 1.2, 0], dist: 3.7, turn: Math.PI - 0.45, pitch: 0.12 },
};
export const ICONS = {
    faceShape: { view: VIEW.face, look: BALD },
    noseType: { view: VIEW.nose, look: BALD },
    earType: { view: VIEW.side, look: BALD },
    hair: { view: VIEW.face3, look: ICON_LOOK },
    beard: { view: VIEW.face3, look: { ...ICON_LOOK, hair: 2 } },
    moustache: { view: VIEW.mouth, look: { ...ICON_LOOK, hair: 2 } },
    sex: { view: VIEW.body, look: ICON_LOOK, with: { 1: { hair: 1, top: 5 } } }, build: { view: VIEW.body, look: ICON_LOOK }, height: { view: VIEW.body, look: ICON_LOOK },
    arms: { view: VIEW.body, look: ICON_LOOK }, legs: { view: VIEW.body, look: ICON_LOOK }, head: { view: VIEW.body, look: ICON_LOOK },
    top: { view: VIEW.upper, look: { ...ICON_LOOK, topColor: 12 } },
    outer: { view: VIEW.body, look: { ...ICON_LOOK, top: 0, topColor: 1, outerColor: 5 } },
    bottom: { view: VIEW.legs, look: { ...ICON_LOOK, top: 0, bottomColor: 13 } },
    shoes: { view: VIEW.feet, look: { ...ICON_LOOK, shoeColor: 1 } },
    gloves: { view: VIEW.hands, look: { ...ICON_LOOK, gloveColor: 4 } },
    hat: { view: VIEW.hat, look: { ...ICON_LOOK, hatColor: 6 } },
    glasses: { view: VIEW.face, look: { ...ICON_LOOK, glassesColor: 0 } },
    neck: { view: VIEW.neck, look: { ...ICON_LOOK, top: 0, topColor: 1, neckColor: 6 } },
    back: { view: VIEW.back, look: { ...ICON_LOOK, backColor: 4 } },
};
