// A realistic wardrobe pool per demo person (no images needed: the planner works on attributes). Random 20+ piece closets are
// drawn from it by impact.mjs. Fields follow src/outfit.ts Item: formality 1 (lounge) .. 5 (black tie), warmth 1 (hot day) .. 5.
const P = (fit, rows) => rows.map(([id, title, kind, colorName, color, formality, warmth, tags]) =>
  ({ id: `p-${fit[0]}-${id}`, title, kind, colorName, color, formality, warmth, tags: tags.split(" ").filter(Boolean), price: 0, source: "closet", fit }));
export const POOL = {
  womens: P("womens", [
    ["tee-white", "White tee", "top", "white", "#eeeff0", 1, 1, "weekend trip"], ["tee-black", "Black tee", "top", "black", "#222222", 1, 1, "weekend concert"],
    ["tee-stripe", "Breton striped tee", "top", "navy", "#2b3550", 2, 2, "weekend brunch"], ["turtle-black", "Black turtleneck", "top", "black", "#29282c", 3, 3, "dinner office winter"],
    ["shirt-white", "White poplin shirt", "top", "white", "#f2f2f2", 3, 2, "office interview meeting"], ["shirt-blue", "Pale blue shirt", "top", "pale blue", "#a9c4de", 3, 2, "office meeting"],
    ["blouse-blush", "Blush satin blouse", "top", "blush", "#e8b8b0", 4, 2, "dinner date wedding"], ["blouse-emerald", "Emerald blouse", "top", "emerald", "#1f6b52", 4, 2, "wedding reception"],
    ["kurti-indigo", "Indigo cotton kurti", "top", "indigo", "#2c3e74", 3, 1, "puja diwali office"], ["kurti-red", "Red festive kurti", "top", "red", "#a3242c", 4, 2, "diwali wedding mehendi"],
    ["knit-cream", "Cream knit sweater", "top", "cream", "#e9e0cf", 2, 4, "winter trip weekend"], ["tank-olive", "Olive tank top", "top", "olive", "#6b6b3a", 1, 1, "beach holiday"],
    ["jeans-blue", "Straight blue jeans", "bottom", "indigo", "#263a56", 2, 3, "weekend trip concert"], ["jeans-black", "Black skinny jeans", "bottom", "black", "#1d1d1f", 2, 3, "concert dinner"],
    ["trousers-black", "Black tailored trousers", "bottom", "black", "#2d2d2d", 4, 3, "office interview"], ["trousers-beige", "Beige wide-leg trousers", "bottom", "beige", "#cdb99c", 3, 2, "office brunch"],
    ["palazzo-white", "White palazzo pants", "bottom", "white", "#f1efe8", 3, 1, "puja diwali haldi"], ["skirt-pleat", "Navy pleated midi skirt", "bottom", "navy", "#26304a", 3, 2, "office dinner"],
    ["skirt-denim", "Denim mini skirt", "bottom", "blue", "#46668c", 1, 1, "weekend beach"], ["shorts-linen", "Linen shorts", "bottom", "sand", "#cbb594", 1, 1, "beach holiday"],
    ["dress-slip", "Black slip dress", "dress", "black", "#1e1e1e", 4, 2, "dinner cocktail date"], ["dress-sun", "Yellow sundress", "dress", "yellow", "#e7c64e", 2, 1, "beach brunch"],
    ["dress-wrap", "Green wrap dress", "dress", "green", "#3d6b4f", 3, 2, "wedding brunch office"], ["dress-shirt", "Striped shirt dress", "dress", "blue", "#7f9cc4", 3, 2, "office brunch"],
    ["anarkali", "Maroon anarkali", "dress", "maroon", "#6e1f2b", 5, 2, "wedding reception diwali"],
    ["blazer-black", "Black blazer", "outer", "black", "#232323", 4, 3, "office interview meeting"], ["blazer-camel", "Camel blazer", "outer", "camel", "#b58a5a", 4, 3, "office dinner"],
    ["cardigan-grey", "Grey cardigan", "outer", "grey", "#9a9a9a", 2, 3, "office weekend"], ["denim-jacket", "Denim jacket", "outer", "blue", "#4f6f93", 2, 3, "trip concert weekend"],
    ["trench-beige", "Beige trench coat", "outer", "beige", "#c2a27c", 3, 4, "rain travel office"], ["puffer-black", "Black puffer jacket", "outer", "black", "#202020", 1, 5, "winter trip hills"],
    ["shawl-pashmina", "Rust pashmina shawl", "outer", "rust", "#a4532f", 4, 3, "wedding diwali winter"],
  ]),
  mens: P("mens", [
    ["tee-white", "White tee", "top", "white", "#eeeff0", 1, 1, "weekend trip"], ["tee-grey", "Grey tee", "top", "heather grey", "#a0a2a5", 1, 1, "weekend trip"],
    ["tee-navy", "Navy tee", "top", "navy", "#253048", 1, 1, "weekend concert"], ["polo-green", "Bottle-green polo", "top", "green", "#24513b", 2, 2, "weekend brunch"],
    ["shirt-white", "White formal shirt", "top", "white", "#f2f2f2", 4, 2, "office interview meeting"], ["shirt-blue", "Light blue formal shirt", "top", "light blue", "#a9c4de", 4, 2, "office interview pitch"],
    ["shirt-chambray", "Chambray shirt", "top", "blue", "#98b4cc", 3, 2, "office dinner"], ["shirt-linen", "White linen shirt", "top", "white", "#efece4", 2, 1, "beach brunch holiday"],
    ["shirt-check", "Flannel check shirt", "top", "red", "#8c3a33", 2, 3, "trip weekend winter"], ["kurta-white", "White cotton kurta", "top", "white", "#f3f0e8", 3, 1, "puja diwali eid"],
    ["kurta-blue", "Blue silk kurta", "top", "blue", "#2f4a85", 4, 2, "wedding diwali reception"], ["sweater-navy", "Navy crew sweater", "top", "navy", "#26304a", 3, 4, "winter office trip"],
    ["jeans-dark", "Dark jeans", "bottom", "indigo", "#212738", 2, 3, "weekend concert trip"], ["jeans-light", "Light-wash jeans", "bottom", "blue", "#6f8fb3", 1, 3, "weekend concert"],
    ["chinos-khaki", "Khaki chinos", "bottom", "khaki", "#b4986e", 3, 2, "office brunch dinner"], ["chinos-navy", "Navy chinos", "bottom", "navy", "#2b3450", 3, 2, "office dinner"],
    ["trousers-grey", "Grey formal trousers", "bottom", "grey", "#6a6a6a", 4, 3, "office interview meeting"], ["trousers-black", "Black formal trousers", "bottom", "black", "#262626", 4, 3, "office interview reception"],
    ["churidar-white", "White churidar", "bottom", "white", "#f1eee6", 3, 1, "puja diwali wedding"], ["shorts-chino", "Chino shorts", "bottom", "sand", "#c9b38f", 1, 1, "beach holiday"],
    ["blazer-navy", "Navy blazer", "outer", "navy", "#24293c", 4, 3, "office interview wedding"], ["blazer-grey", "Grey suit jacket", "outer", "grey", "#5d5f63", 5, 3, "interview office reception"],
    ["nehru-maroon", "Maroon Nehru jacket", "outer", "maroon", "#6b2330", 4, 2, "wedding diwali reception"], ["overshirt-olive", "Olive overshirt", "outer", "olive", "#5f5f3c", 2, 3, "weekend trip"],
    ["denim-jacket", "Denim jacket", "outer", "blue", "#4f6f93", 2, 3, "trip concert weekend"], ["bomber-black", "Black bomber", "outer", "black", "#232323", 2, 3, "concert weekend"],
    ["puffer-navy", "Navy puffer jacket", "outer", "navy", "#1f2a44", 1, 5, "winter trip hills"], ["trench-stone", "Stone raincoat", "outer", "stone", "#b9ad97", 3, 4, "rain travel office"],
  ]),
};
