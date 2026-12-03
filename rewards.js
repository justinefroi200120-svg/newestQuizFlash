'use strict';
const {randomInt}=require('crypto');
const PATCHES=Object.freeze([
  {
    "id": "bookworm",
    "name": "Bookworm",
    "rarity": "Common",
    "icon": "📚"
  },
  {
    "id": "bright-idea",
    "name": "Bright Idea",
    "rarity": "Common",
    "icon": "💡"
  },
  {
    "id": "sprout",
    "name": "Sprout",
    "rarity": "Common",
    "icon": "🌱"
  },
  {
    "id": "busy-bee",
    "name": "Busy Bee",
    "rarity": "Common",
    "icon": "🐝"
  },
  {
    "id": "pencil-pro",
    "name": "Pencil Pro",
    "rarity": "Common",
    "icon": "✏️"
  },
  {
    "id": "number-ninja",
    "name": "Number Ninja",
    "rarity": "Common",
    "icon": "🔢"
  },
  {
    "id": "puzzle-solver",
    "name": "Puzzle Solver",
    "rarity": "Common",
    "icon": "🧩"
  },
  {
    "id": "little-star",
    "name": "Little Star",
    "rarity": "Common",
    "icon": "⭐"
  },
  {
    "id": "paper-plane",
    "name": "Paper Plane",
    "rarity": "Common",
    "icon": "✈️"
  },
  {
    "id": "curious-cat",
    "name": "Curious Cat",
    "rarity": "Common",
    "icon": "🐱"
  },
  {
    "id": "trailblazer",
    "name": "Trailblazer",
    "rarity": "Uncommon",
    "icon": "🧭"
  },
  {
    "id": "steady-oak",
    "name": "Steady Oak",
    "rarity": "Uncommon",
    "icon": "🌳"
  },
  {
    "id": "stargazer",
    "name": "Stargazer",
    "rarity": "Uncommon",
    "icon": "🔭"
  },
  {
    "id": "ocean-explorer",
    "name": "Ocean Explorer",
    "rarity": "Uncommon",
    "icon": "🌊"
  },
  {
    "id": "butterfly",
    "name": "Butterfly",
    "rarity": "Uncommon",
    "icon": "🦋"
  },
  {
    "id": "brainwave",
    "name": "Brainwave",
    "rarity": "Uncommon",
    "icon": "🧠"
  },
  {
    "id": "atom-ace",
    "name": "Atom Ace",
    "rarity": "Uncommon",
    "icon": "⚛️"
  },
  {
    "id": "lightning-mind",
    "name": "Lightning Mind",
    "rarity": "Rare",
    "icon": "⚡"
  },
  {
    "id": "rocket-scholar",
    "name": "Rocket Scholar",
    "rarity": "Rare",
    "icon": "🚀"
  },
  {
    "id": "summit-seeker",
    "name": "Summit Seeker",
    "rarity": "Rare",
    "icon": "⛰️"
  },
  {
    "id": "comet",
    "name": "Comet",
    "rarity": "Rare",
    "icon": "☄️"
  },
  {
    "id": "crystal-sage",
    "name": "Crystal Sage",
    "rarity": "Rare",
    "icon": "💎"
  },
  {
    "id": "orbit-explorer",
    "name": "Orbit Explorer",
    "rarity": "Rare",
    "icon": "🪐"
  },
  {
    "id": "phoenix-scholar",
    "name": "Phoenix Scholar",
    "rarity": "Epic",
    "icon": "🔥"
  },
  {
    "id": "moon-guardian",
    "name": "Moon Guardian",
    "rarity": "Epic",
    "icon": "🌙"
  },
  {
    "id": "golden-lotus",
    "name": "Golden Lotus",
    "rarity": "Epic",
    "icon": "🪷"
  },
  {
    "id": "celestial-owl",
    "name": "Celestial Owl",
    "rarity": "Epic",
    "icon": "🦉"
  },
  {
    "id": "crown-of-wisdom",
    "name": "Crown of Wisdom",
    "rarity": "Legendary",
    "icon": "👑"
  },
  {
    "id": "cosmic-dragon",
    "name": "Cosmic Dragon",
    "rarity": "Legendary",
    "icon": "🐉"
  },
  {
    "id": "eternal-sun",
    "name": "Eternal Sun",
    "rarity": "Legendary",
    "icon": "☀️"
  }
].map(Object.freeze));
const TIERS=Object.freeze([{"name":"Common","weight":50},{"name":"Uncommon","weight":25},{"name":"Rare","weight":15},{"name":"Epic","weight":8},{"name":"Legendary","weight":2}].map(Object.freeze));
const CORRECT_PER_PATCH=15;
function earnedCount(correct){return Math.min(PATCHES.length,Math.floor(Math.max(0,Number(correct)||0)/CORRECT_PER_PATCH));}
function availableTiers(owned){const ids=new Set(owned.map(p=>p.id));return TIERS.filter(t=>PATCHES.some(p=>p.rarity===t.name&&!ids.has(p.id)));}
function allocatePatches(existing,correct,pick=randomInt){
 const have=new Set(existing.map(p=>p.id)),fresh=[],count=Math.max(0,earnedCount(correct)-have.size);
 for(let i=0;i<count;i++){
 const pool=PATCHES.filter(p=>!have.has(p.id));const tiers=TIERS.filter(t=>pool.some(p=>p.rarity===t.name));
 if(!tiers.length)break;
 let roll=pick(tiers.reduce((n,t)=>n+t.weight,0));let tier=tiers[0];
 for(const t of tiers){if(roll<t.weight){tier=t;break;}roll-=t.weight;}
 const options=pool.filter(p=>p.rarity===tier.name),patch=options[pick(options.length)];
 have.add(patch.id);fresh.push({id:patch.id,earned_at:new Date()});
 }
 return fresh;
}
module.exports={PATCHES,TIERS,CORRECT_PER_PATCH,earnedCount,availableTiers,allocatePatches};
