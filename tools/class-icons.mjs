/* أيقونات التصنيفات: كل تصنيف ليه أيقونة Fluent 3D Emoji خاصة بيه (MIT)،
   مفيش تصنيفين بنفس الملف. السكربت ده بيبني الخريطة وينزّل الملفات محليًا. */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const tree = JSON.parse(fs.readFileSync('/tmp/tree.json','utf8')).tree
  .filter(x => x.path.endsWith('_3d.png')).map(x => x.path);
const byName = new Map(); for (const p of tree) byName.set(p.split('/')[1], p);
const NAMES = [...byName.keys()];

const RANK = {
 pain:['bandage','pill','syringe','thermometer','bone','tooth','brain','hot beverage','ice','olive','skull','anatomical heart','stethoscope','droplet','sparkle','massage'],
 abx:['microbe','test tube','petri','dna','mushroom','mosquito','worm','soap','lab coat','microscope','shield','pill','syringe','gloves','bubble','drop of blood','hospital','stethoscope'],
 cold:['sneez','thermometer','mask','lungs','lemon','honey','teacup','bed','ice','pill','hot beverage','steaming','nose','droplet','cloud'],
 allergy:['flower','sunflower','eye','cat','dog','wilted','shield','sparkle','bubble','nose','rose','cactus','herb','seedling','cloud','sneez'],
 heart:['anatomical heart','drop of blood','stethoscope','droplet','balance scale','olive','avocado','pill','syringe','banana','salt','broccoli','apple','egg','fish','cheese','peanut','carrot','biceps'],
 dm:['syringe','candy','lollipop','chocolate','doughnut','cake','apple','broccoli','test tube','drop of blood','banana','carrot','egg','milk','fish','avocado','peanut','cheese','honey'],
 gi:['leafy','herb','teacup','bowl','bread','toilet','steaming','bubble','pill','honey','banana','apple','carrot','milk','egg','fish','olive','avocado','broccoli','seedling','droplet','sparkle','stethoscope','salt'],
 vit:['seedling','herb','lemon','banana','apple','broccoli','carrot','milk','egg','honey','peanut','cheese','fish','avocado','pill','sparkle','orange circle','dna','leafy','bread','olive','candy','ice cream','cupcake','doughnut','chocolate','lollipop','cake','bubble','droplet','sun','cactus','rose','flower','cloud','grapes','melon','peach','pear','pineapple','strawberr','cherry','kiwi','mango','coconut','tomato','corn','pepper','potato','onion','garlic','cucumber','rice','bean','salt','nut','watermelon','blueberr'],
 skin:['lotion','soap','sponge','bubble','sun','mirror','razor','comb','sparkle','droplet','lipstick','nail polish','bathtub','shower','rose','cactus','flower','herb','seedling','toothbrush','tooth','hair','wave','sweat'],
 neuro:['brain','zzz','sleeping','cloud','sparkle','puzzle','thought','speech','eye','ear','crescent','star','lightning','head','skull','wave','heart','face'],
 paed:['baby','teddy','balloon','puzzle','chick','ice cream','cupcake','lollipop','candy','doughnut','chocolate','cake','apple','banana','milk','egg','broccoli','carrot'],
 hormone:['dna','test tube','balance scale','egg','seedling','ribbon','baby','heart with ribbon','syringe','pill','pregnan','droplet','anatomical heart','biceps','sparkle','nest'],
 onco:['ribbon','microscope','dna','test tube','shield','drop of blood','hospital','crab','petri','lab coat','pill','syringe','gloves','microbe','sparkle','bubble','stethoscope'],
 other:['pill','label','memo','clipboard','package','sparkle','test tube','microscope','herb','bubble','droplet','sparkler','box','bookmark','notebook','page','pushpin','salt'],
};
const G = [
 ['pain',/nsaid|analges|antipyr|antimigrain|migraine|muscle relax|antigout|anaesth|anesth|steroid|glucocorticoid|rheumat|anti-inflammatory|anti inflammatory/],
 ['abx',/antibiot|penicillin|cephalospor|macrolid|quinolon|antiviral|anti-viral|antifungal|antiparasit|antimicrobial|sulfa|tubercul|vaccin|antiprotozo|aminoglycoside|anthelmintic|antihelminthic|scabicide|uti infection/],
 ['cold',/cold|cough|flu|fever|mucolytic|expectorant|bronch|throat|lozenge|mouth wash|oral care|antitussive|asthma|inhaler|respir|copd/],
 ['allergy',/allerg|antihistamin|nasal|decongest|sinus|ophthalm|eye|mydriatic|glaucoma|contact lens|corneal/],
 ['heart',/hypertens|cardiac|cardio|beta blocker|diuretic|nitrate|arrhythm|angina|ischemic|lipid|cholesterol|statin|anticoag|antiplatlet|antiplatelet|thromb|anemia|iron supplement|blood-coagulation|haemostatic|hemostatic|vascular|hematopoietic|bleedding/],
 ['dm',/diabet|insulin|hypoglyc/],
 ['gi',/gastro|peptic|ulcer|antacid|laxativ|antidiarr|antiemet|liver|hepat|digest|probiotic|hemorrhoid|colon|antispasmod|vomit|antiflatulent|git disturbance|travelers diarrhea|haemorrhoids/],
 ['vit',/vitamin|mineral|supplement|calcium|omega|protein|nutrition|amino|zinc|tonic|energy|antioxidant|milk products|sweetener|\bors\b|magnesium|saline|drinks/],
 ['skin',/skin|hair|topical|cream|ointment|whiten|moistur|sun|sunblock|acne|dermat|shampoo|nail|scalp|antiseptic|wound|scar|soap|vaginal|massage|soothing|firming|healing|psoriasis|diaper|lubricant/],
 ['neuro',/psychiatr|epilep|anticonvuls|parkinson|nootropic|\bcns\b|anticholinesterase|dopamine|5-ht3|adhd|attention-deficit|antimuscarinic|diamine oxidase|cerebral circulatory/],
 ['paed',/paediatr|pediatr|infant|baby/],
 ['hormone',/contracept|progesterone|androgen|infertility|lactagogue|aphrodisiac|osteoporosis|prostate|urinary|incontinence|weight loss|delay action|urination-difficulty|enzyme replacement/],
 ['onco',/antineoplastic|immunosuppress|immune enhancer|immunoglobulin|immunity booster|sterile solution|radiographic/],
];
const groupOf = c => (G.find(([,re]) => re.test(c)) || ['other'])[0];
const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');

const cat = JSON.parse(fs.readFileSync('data/catalogue.json','utf8'));
const ki = cat.keys.indexOf('cls'); const cnt = {};
for (const r of cat.rows) { const c = r[ki]||'other'; cnt[c]=(cnt[c]||0)+1; }
const classes = Object.keys(cnt).filter(c=>c!=='other').sort((a,b)=>cnt[b]-cnt[a]);

/* ترتيب المرشّحين لكل مجموعة حسب الأولوية، وبعدين أبجديًا */
function poolFor(g) {
  const seen = new Set(), out = [];
  for (const kw of RANK[g] || RANK.other) {
    const hits = NAMES.filter(n => n.toLowerCase().includes(kw)).sort();
    for (const h of hits) if (!seen.has(h)) { seen.add(h); out.push(h); }
  }
  return out;
}
const used = new Set(); const map = {}; const weak = [];
for (const c of classes) {
  const g = groupOf(c);
  let pick = poolFor(g).find(n => !used.has(n));
  if (!pick) { pick = NAMES.filter(n=>!used.has(n)).sort()[0]; weak.push(c); }
  used.add(pick); map[c] = pick;
}
fs.writeFileSync('data/class-icons.json', JSON.stringify(map, null, 0));
fs.mkdirSync('icons/cls', { recursive: true });
const files = new Map();
for (const [cls, emoji] of Object.entries(map)) files.set(slug(emoji)+'.png', byName.get(emoji));
let n = 0;
for (const [file, path] of files) {
  const dest = 'icons/cls/' + file;
  if (fs.existsSync(dest)) continue;
  execFileSync('curl', ['-sfL', '-o', dest, 'https://raw.githubusercontent.com/microsoft/fluentui-emoji/main/' + encodeURI(path)]);
  n++;
}
console.log('classes', Object.keys(map).length, '| distinct icons', new Set(Object.values(map)).size, '| downloaded', n, '| weak', weak.length);
console.log('weak:', weak.join(', '));
