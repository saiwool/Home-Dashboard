// Grocery list parsing and aisle categories.
// Pure functions: no browser or database calls. The shopping page uses these
// to turn a typed or dictated list into named items, then groups the list in
// store-walk order.

import { nameForLinkOnly, stripProductUrls } from './productLinks.js'

export const GROCERY_CATEGORIES = Object.freeze([
  'Produce',
  'Bakery & Bread',
  'Meat & Seafood',
  'Dairy & Eggs',
  'Frozen',
  'Pantry',
  'Snacks',
  'Beverages',
  'Baby',
  'Personal Care & Health',
  'Household & Cleaning',
  'Pet',
  'Other',
])

const CATEGORY_SET = new Set(GROCERY_CATEGORIES)

const LEADING_CATEGORY = new Map([
  ['frozen', 'Frozen'],
  ['canned', 'Pantry'],
  ['jarred', 'Pantry'],
  ['dried', 'Pantry'],
])

const NUMBER_WORDS = new Map([
  ['one', '1'], ['two', '2'], ['three', '3'], ['four', '4'], ['five', '5'],
  ['six', '6'], ['seven', '7'], ['eight', '8'], ['nine', '9'], ['ten', '10'],
  ['eleven', '11'], ['twelve', '12'], ['thirteen', '13'], ['fourteen', '14'],
  ['fifteen', '15'], ['sixteen', '16'], ['seventeen', '17'], ['eighteen', '18'],
  ['nineteen', '19'], ['twenty', '20'], ['thirty', '30'], ['forty', '40'],
  ['fifty', '50'], ['half', '1/2'], ['quarter', '1/4'],
])

// Canonical unit, then how it prints for 1 and for any other amount.
const UNIT_BASE = new Map([
  ['pound', 'lb'], ['pounds', 'lb'], ['lb', 'lb'], ['lbs', 'lb'],
  ['ounce', 'oz'], ['ounces', 'oz'], ['oz', 'oz'],
  ['gallon', 'gal'], ['gallons', 'gal'], ['gal', 'gal'],
  ['quart', 'qt'], ['quarts', 'qt'], ['qt', 'qt'],
  ['pint', 'pt'], ['pints', 'pt'], ['pt', 'pt'],
  ['cup', 'cup'], ['cups', 'cup'],
  ['liter', 'L'], ['liters', 'L'], ['litre', 'L'], ['litres', 'L'],
  ['milliliter', 'ml'], ['milliliters', 'ml'], ['ml', 'ml'],
  ['kilogram', 'kg'], ['kilograms', 'kg'], ['kg', 'kg'],
  ['gram', 'g'], ['grams', 'g'],
  ['dozen', 'dozen'], ['dozens', 'dozen'],
  ['pack', 'pack'], ['packs', 'pack'], ['package', 'package'], ['packages', 'package'],
  ['bag', 'bag'], ['bags', 'bag'],
  ['box', 'box'], ['boxes', 'box'],
  ['can', 'can'], ['cans', 'can'],
  ['bottle', 'bottle'], ['bottles', 'bottle'],
  ['jar', 'jar'], ['jars', 'jar'],
  ['bunch', 'bunch'], ['bunches', 'bunch'],
  ['head', 'head'], ['heads', 'head'],
  ['loaf', 'loaf'], ['loaves', 'loaf'],
  ['stick', 'stick'], ['sticks', 'stick'],
  ['clove', 'clove'], ['cloves', 'clove'],
  ['slice', 'slice'], ['slices', 'slice'],
  ['piece', 'piece'], ['pieces', 'piece'],
  ['count', 'ct'], ['ct', 'ct'],
  ['each', 'each'],
])

const UNIT_SINGULAR = {
  lb: 'lb', oz: 'oz', gal: 'gal', qt: 'qt', pt: 'pt', cup: 'cup', L: 'L', ml: 'ml',
  kg: 'kg', g: 'g', dozen: 'dozen', pack: 'pack', package: 'package', bag: 'bag',
  box: 'box', can: 'can', bottle: 'bottle', jar: 'jar', bunch: 'bunch', head: 'head',
  loaf: 'loaf', stick: 'stick', clove: 'clove', slice: 'slice', piece: 'piece', ct: 'ct', each: 'each',
}

const UNIT_PLURAL = {
  lb: 'lbs', oz: 'oz', gal: 'gal', qt: 'qt', pt: 'pt', cup: 'cups', L: 'L', ml: 'ml',
  kg: 'kg', g: 'g', dozen: 'dozen', pack: 'packs', package: 'packages', bag: 'bags',
  box: 'boxes', can: 'cans', bottle: 'bottles', jar: 'jars', bunch: 'bunches', head: 'heads',
  loaf: 'loaves', stick: 'sticks', clove: 'cloves', slice: 'slices', piece: 'pieces', ct: 'ct', each: 'each',
}

// These can start a quantity with no number: "bunch of bananas", "dozen eggs".
const NUMBERLESS_UNITS = new Set([
  'dozen', 'bunch', 'head', 'loaf', 'stick', 'clove', 'bag', 'box', 'can',
  'jar', 'bottle', 'pack', 'package', 'slice', 'piece',
])

const SMALL_WORDS = new Set(['and', 'of', 'with', 'for', 'the', 'or', 'in', 'on', 'a', 'an'])

const IRREGULAR_PLURAL = new Map([
  ['leaf', 'leaves'],
  ['loaf', 'loaves'],
  ['potato', 'potatoes'],
  ['tomato', 'tomatoes'],
])

// Single-word items whose automatic plural would mean something else, or that
// are already plural / uncountable in a way that should not spawn a second key.
const NO_INFLECT = new Set([
  'asparagus', 'hummus', 'couscous', 'molasses', 'oats', 'pepper', 'peppers', 'greens',
])

const PHRASE_MAP = new Map()
const BASE_PHRASES = new Set()
let maxPhraseWords = 1

function otherForms(word) {
  const irregular = IRREGULAR_PLURAL.get(word)
  if (irregular) return [irregular]
  for (const [singular, plural] of IRREGULAR_PLURAL) {
    if (plural === word) return [singular]
  }
  if (word.endsWith('ies') && word.length > 4) return [word.slice(0, -3) + 'y']
  if (/(?:ses|xes|zes|ches|shes|oes)$/.test(word) && word.length > 4) return [word.slice(0, -2)]
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return [word.slice(0, -1)]
  if (/[^aeiou]y$/.test(word)) return [word.slice(0, -1) + 'ies']
  if (/(?:s|x|z|ch|sh)$/.test(word)) return [word + 'es']
  return [word + 's']
}

function addPhrase(phrase, category) {
  const key = phrase.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!key || !CATEGORY_SET.has(category) || category === 'Other') return
  const parts = key.split(' ')
  const keys = [key]
  const last = parts[parts.length - 1]
  const allow = !/\d/.test(key) && (parts.length > 1 || !NO_INFLECT.has(key))
  if (allow) {
    for (const alt of otherForms(last)) {
      const copy = parts.slice()
      copy[copy.length - 1] = alt
      keys.push(copy.join(' '))
    }
  }
  for (const candidate of keys) {
    if (!PHRASE_MAP.has(candidate)) PHRASE_MAP.set(candidate, category)
  }
  if (PHRASE_MAP.get(key) === category) BASE_PHRASES.add(key)
  maxPhraseWords = Math.max(maxPhraseWords, parts.length)
}

function define(category, text) {
  for (const phrase of text.split(',')) addPhrase(phrase, category)
}

define('Produce', `
  apple, banana, orange, clementine, mandarin, tangerine, grapefruit, lemon, lime,
  avocado, mango, pineapple, watermelon, cantaloupe, honeydew, grape, strawberry,
  blueberry, raspberry, blackberry, cherry, peach, nectarine, plum, apricot, pear,
  kiwi, papaya, pomegranate, fig, cranberry, plantain, persimmon, guava, passion fruit,
  dragon fruit, lychee, rhubarb, kumquat, jackfruit, quince, currant, gooseberry,
  boysenberry, mulberry, blood orange, navel orange, satsuma, starfruit, medjool date,
  lettuce, romaine, romaine lettuce, spinach, baby spinach, kale, baby kale, arugula,
  cabbage, green cabbage, red cabbage, napa cabbage, bok choy, swiss chard, collard greens,
  mustard greens, mixed greens, spring mix, iceberg, iceberg lettuce, butter lettuce,
  carrot, baby carrot, celery, cucumber, zucchini, yellow squash, butternut squash,
  acorn squash, spaghetti squash, delicata squash, pumpkin, tomato, cherry tomato,
  grape tomato, roma tomato, potato, baby potato, red potato, russet potato, yukon gold,
  sweet potato, yam, onion, red onion, yellow onion, white onion, sweet onion, green onion,
  scallion, shallot, leek, garlic, ginger, broccoli, broccolini, cauliflower, brussels sprout,
  asparagus, green bean, wax bean, snap pea, snow pea, sugar snap pea, pea, corn,
  corn on the cob, eggplant, bell pepper, red bell pepper, green bell pepper,
  yellow bell pepper, jalapeno, serrano, poblano, habanero, banana pepper, shishito,
  mushroom, portobello, shiitake, cremini, button mushroom, radish, beet, turnip,
  parsnip, fennel, artichoke, okra, cilantro, parsley, basil, mint, dill, rosemary,
  thyme, sage, chives, radicchio, endive, watercress, bean sprout, jicama, daikon,
  tomatillo, rutabaga, kohlrabi, taro, yuca, chayote, microgreen, salad mix, coleslaw mix, peppers,
  salad kit, romaine heart, lemongrass, turmeric root, fresno pepper, anaheim pepper,
  kimchi, guacamole, tofu, tempeh, coleslaw, fruit salad, herb, produce, salad,
  cabbage, celery heart, corn cob, thai basil, galangal, nopales, cactus, chard
`)

define('Bakery & Bread', `
  bread, white bread, wheat bread, whole wheat bread, whole grain bread, sourdough,
  rye bread, rye, pumpernickel, bagel, everything bagel, plain bagel, english muffin,
  muffin, croissant, bun, hamburger bun, hot dog bun, slider bun, dinner roll, roll,
  tortilla, flour tortilla, corn tortilla, pita, pita bread, naan, baguette, ciabatta,
  brioche, texas toast, wrap, flatbread, biscuit, donut, doughnut, cake, cupcake,
  pie crust, focaccia, challah, hawaiian roll, kaiser roll, hoagie roll, sub roll,
  sandwich bread, sliced bread, garlic bread, pretzel bun, potato bun, brioche bun,
  cinnamon roll, coffee cake, pound cake, cheesecake, french bread, italian bread,
  multigrain bread, gluten free bread, pizza dough, pizza crust, breadstick, garlic knot,
  lavash, roti, chapati, paratha, arepa, pastry, scone, danish, croissant, bagel thin,
  crescent roll, sticky bun, angel food cake, fruit pie, bakery cookie, naan bread,
  pita pocket, english muffin, crumpet, bread loaf
`)

define('Meat & Seafood', `
  chicken, chicken breast, chicken thigh, chicken wing, chicken tender, chicken leg,
  chicken drumstick, whole chicken, rotisserie chicken, ground chicken, cornish hen,
  turkey, ground turkey, turkey breast, turkey bacon, turkey sausage, bacon, pork,
  pork chop, pork loin, pork tenderloin, pork shoulder, pork belly, ground pork, ham,
  sausage, italian sausage, breakfast sausage, bratwurst, chorizo, andouille, hot dog,
  kielbasa, salami, pepperoni, prosciutto, pancetta, beef, ground beef, steak, ribeye,
  sirloin, new york strip, filet mignon, flank steak, skirt steak, brisket, chuck roast,
  pot roast, short rib, stew meat, cube steak, lamb, lamb chop, ground lamb,
  leg of lamb, veal, bison, ground bison, duck, corned beef, pastrami, roast beef,
  lunch meat, deli meat, deli turkey, deli ham, bologna, liver, canadian bacon,
  salmon, tuna, cod, tilapia, halibut, mahi mahi, trout, catfish, swordfish, sardine,
  anchovy, shrimp, prawn, crab, lobster, scallop, mussel, clam, oyster, squid,
  calamari, fish, fish fillet, crab meat, imitation crab, smoked salmon, lox,
  crawfish, octopus, sea bass, snapper, pollock, haddock, ground chuck, ground sirloin,
  hamburger patty, beef patty, oxtail, tri tip, prime rib, porterhouse, pork rib,
  baby back rib, spare rib, ham steak, whole turkey, turkey leg, duck breast, venison,
  brat, polish sausage, chicken sausage, chorizo, linguica, mortadella, soppressata,
  beyond burger, impossible burger, veggie burger, chicken thigh, chicken wing,
  salmon fillet, shrimp, crab leg, lobster tail, scallop, cod fillet, tilapia fillet,
  bacon, ham, steak, ground turkey, turkey burger, chicken breast, pork chop
`)

define('Dairy & Eggs', `
  milk, whole milk, skim milk, 2% milk, 1% milk, 2 percent milk, chocolate milk,
  buttermilk, lactose free milk, half and half, heavy cream, heavy whipping cream,
  whipping cream, light cream, sour cream, cream cheese, butter, unsalted butter,
  salted butter, margarine, ghee, egg, cheddar, sharp cheddar, mild cheddar, mozzarella,
  fresh mozzarella, parmesan, swiss, provolone, gouda, brie, feta, goat cheese, cotija,
  pepper jack, colby jack, american cheese, cheese, shredded cheese, sliced cheese,
  string cheese, cheese stick, cottage cheese, ricotta, yogurt, greek yogurt,
  vanilla yogurt, plain yogurt, kefir, creamer, coffee creamer, whipped cream,
  almond milk, oat milk, soy milk, rice milk, creme fraiche, mascarpone, queso fresco,
  queso blanco, paneer, halloumi, blue cheese, gorgonzola, gruyere, manchego, muenster,
  monterey jack, vegan cheese, burrata, mozzarella ball, cheese curd, skyr, egg white,
  liquid egg, brown egg, shredded cheddar, shredded mozzarella, romano, asiago, fontina,
  havarti, butter stick, plant butter, strawberry milk, a2 milk, yogurt drink,
  pepper jack cheese, colby, camembert, parmigiano, pecorino, labneh, fromage blanc,
  whipped butter, salted butter, unsalted butter, half and half, sour cream, cream,
  mexican blend cheese, cheddar cheese, mozzarella cheese, parmesan cheese
`)

define('Frozen', `
  ice cream, gelato, sorbet, sherbet, popsicle, ice pop, frozen pizza, pizza,
  french fry, tater tot, waffle, frozen waffle, breakfast sandwich, frozen meal,
  tv dinner, frozen burrito, dumpling, potsticker, edamame, chicken nugget, fish stick,
  mozzarella stick, onion ring, corn dog, pizza roll, hot pocket, egg roll, spring roll,
  pierogi, hash brown, ice, ice cube, whipped topping, cool whip, frozen yogurt,
  ice cream sandwich, ice cream bar, fruit bar, frozen dessert, frozen vegetable,
  frozen fruit, frozen berry, mixed vegetable, fish and chips, garlic bread,
  breakfast burrito, pot sticker, frozen dinner, ice cream cone, fudge pop, bomb pop,
  frozen pie, meatball, vegetarian burger, cauliflower crust, frozen smoothie,
  acai, frozen acai, frozen mango, frozen strawberry, frozen blueberry, frozen corn,
  frozen broccoli, frozen spinach, onion rings, tater tots, waffle fries, sweet potato fry,
  frozen fry, chicken patty, fish fillet frozen, frozen fish, frozen shrimp,
  frozen pizza, cheese pizza, pepperoni pizza
`)

define('Pantry', `
  rice, brown rice, white rice, jasmine rice, basmati rice, arborio rice, wild rice,
  sushi rice, pasta, spaghetti, penne, rigatoni, macaroni, fusilli, rotini, farfalle,
  linguine, fettuccine, angel hair, orzo, lasagna noodle, noodle, ramen, rice noodle,
  egg noodle, udon, soba, flour, all purpose flour, bread flour, cake flour, almond flour,
  coconut flour, whole wheat flour, sugar, white sugar, brown sugar, powdered sugar,
  confectioners sugar, baking soda, baking powder, yeast, cornstarch, vanilla,
  vanilla extract, cocoa, cocoa powder, chocolate chip, oil, olive oil,
  extra virgin olive oil, vegetable oil, canola oil, sesame oil, avocado oil, coconut oil,
  peanut oil, cooking spray, vinegar, apple cider vinegar, balsamic vinegar, white vinegar,
  rice vinegar, red wine vinegar, soy sauce, tamari, salt, pepper, black pepper,
  salt and pepper, cinnamon, cumin, paprika, smoked paprika, chili powder, garlic powder,
  onion powder, italian seasoning, oregano, bay leaf, cayenne, red pepper flake,
  crushed red pepper, turmeric, nutmeg, clove, allspice, taco seasoning, ranch seasoning,
  curry powder, garam masala, coriander, cardamom, peanut butter, almond butter,
  sunflower butter, jelly, jam, strawberry jam, grape jelly, honey, maple syrup, syrup,
  nutella, tomato sauce, pasta sauce, marinara, alfredo sauce, pizza sauce, salsa,
  ketchup, mustard, dijon, mayo, mayonnaise, relish, bbq sauce, barbecue sauce, hot sauce,
  worcestershire, teriyaki sauce, fish sauce, oyster sauce, hoisin, sriracha,
  buffalo sauce, ranch dressing, salad dressing, italian dressing, caesar dressing,
  chicken broth, beef broth, vegetable broth, chicken stock, beef stock, vegetable stock,
  bone broth, broth, stock, bouillon, diced tomato, crushed tomato, tomato paste,
  canned tomato, black bean, kidney bean, pinto bean, chickpea, garbanzo, cannellini,
  white bean, navy bean, refried bean, baked bean, pork and beans, lentil, canned corn,
  canned tuna, canned chicken, canned salmon, soup, chicken noodle soup, tomato soup,
  cream of chicken, cream of mushroom, mac and cheese, macaroni and cheese, oatmeal,
  rolled oat, steel cut oat, quinoa, couscous, barley, farro, polenta, grits, cornmeal,
  breadcrumb, panko, crouton, cereal, cheerios, granola, pancake mix, waffle mix,
  cake mix, brownie mix, stuffing, gravy, applesauce, raisin, dried cranberry, prune,
  shredded coconut, coconut milk, condensed milk, evaporated milk, spam, canned chili,
  pickle, olive, green olive, black olive, kalamata olive, artichoke heart,
  roasted red pepper, caper, pesto, curry paste, tahini, miso, nori, seaweed, rice paper,
  gochujang, mirin, harissa, zaatar, molasses, corn syrup, agave, marshmallow,
  food coloring, sprinkle, shortening, pie filling, pumpkin puree, canned pumpkin,
  slivered almond, sliced almond, chia seed, flax seed, sesame seed, poppy seed,
  chocolate syrup, caramel sauce, enchilada sauce, salsa verde, tomato paste,
  chicken broth, ramen noodle, instant rice, hamburger helper, taco seasoning,
  onion soup mix, cream of celery, minestrone, maple syrup, sweetened condensed milk,
  coconut cream, red curry paste, green curry paste, chipotle, adobo, breadcrumb,
  panko breadcrumb, italian breadcrumb, self rising flour, powdered milk, cocoa powder,
  vanilla extract, active dry yeast, instant yeast, baking chocolate, cream of tartar,
  lemon extract, almond extract, brown sugar, powdered sugar, white sugar, canola oil,
  olive oil, vegetable oil, sesame oil, rice vinegar, apple cider vinegar, soy sauce,
  hot sauce, ketchup, mustard, mayonnaise, peanut butter, jelly, honey, pasta, rice,
  spaghetti, black beans, chickpeas, kidney beans, pinto beans, tomato sauce, salsa,
  chicken noodle soup, tuna can, chunk light tuna, albacore, sardine can, oyster,
  sweet and sour sauce, oil and vinegar, bread and butter pickle, dill pickle,
  relish, sauerkraut, capers, olives, pickles, pasta sauce, marinara sauce, alfredo,
  macaroni and cheese, kraft dinner, rice a roni, stuffing mix, gravy mix, cornbread mix,
  biscuit mix, pancake mix, syrup, pancake syrup, chocolate chip, white chocolate chip,
  butterscotch chip, sprinkles, food coloring, cooking oil, vegetable broth, beef broth
`)

define('Snacks', `
  chip, potato chip, tortilla chip, corn chip, pita chip, pretzel, cracker,
  graham cracker, goldfish, popcorn, microwave popcorn, kettle corn, granola bar,
  protein bar, candy, chocolate, chocolate bar, milk chocolate, dark chocolate,
  white chocolate, gummy, cookie, oreo, trail mix, mixed nuts, beef jerky, jerky,
  fruit snack, pudding, jello, rice cake, chex mix, veggie straw, cheese puff,
  pork rind, fruit leather, gum, chewing gum, candy bar, licorice, saltine, triscuit,
  cheez it, wheat thin, animal cracker, wafer, chocolate chip cookie, sandwich cookie,
  popcorn, granola bar, kind bar, nut mix, roasted almond, roasted peanut, peanut,
  almond, pistachio, walnut, pecan, cashew, macadamia, rice cracker, water cracker,
  cheese cracker, graham cracker, pretzel, tortilla chip, potato chip, corn chip,
  pita chip, snack bar, fruit roll up, applesauce pouch, gummy bear, chocolate candy,
  mint, sunflower seed, rice cake, pudding cup, gelatin, jello cup, trail mix,
  beef stick, cheese cracker, goldfish cracker, pirate booty, veggie chip, kale chip,
  popcorn bag, microwave popcorn, cookie pack, oreo, chip bag, dorito, cheeto, lays,
  ruffles, pringle, tostitos, sunchip, rxbar, clif bar, granola, snack mix
`)

define('Beverages', `
  water, sparkling water, bottled water, spring water, seltzer, club soda, tonic water,
  soda water, soda, pop, coke, coca cola, pepsi, sprite, ginger ale, root beer,
  dr pepper, 7 up, orange soda, grape soda, cream soda, cola, juice, orange juice,
  apple juice, cranberry juice, grape juice, pineapple juice, tomato juice,
  grapefruit juice, lemonade, limeade, fruit punch, juice box, coffee, ground coffee,
  coffee bean, k cup, kcup, coffee pod, tea, green tea, black tea, herbal tea,
  chamomile, peppermint tea, iced tea, sweet tea, energy drink, sports drink, gatorade,
  powerade, coconut water, kombucha, cold brew, iced coffee, hot chocolate, hot cocoa,
  apple cider, beer, wine, la croix, flavored water, vitamin water, soda stream,
  topo chico, ginger beer, cola, diet coke, diet pepsi, coke zero, sparkling water,
  mineral water, iced tea, lemonade, orange juice, apple juice, cranberry juice,
  coffee, tea, green tea, black tea, juice box, capri sun, bodyarmor, prime drink,
  red bull, monster energy, gatorade, powerade, coconut water, kombucha, cold brew,
  oat milk latte, espresso, decaf coffee, decaf, herbal tea, chamomile tea, chai,
  sweet tea, unsweet tea, root beer, dr pepper, sprite, pepsi, coke, 7up, seven up
`)

define('Baby', `
  diaper, wipes, baby wipe, formula, baby formula, infant formula, baby food,
  baby cereal, baby shampoo, baby lotion, baby wash, baby powder, baby oil, pacifier,
  baby bottle, sippy cup, diaper cream, diaper rash cream, rash cream, bib, nursing pad,
  baby puff, teether, pull up, training pant, swim diaper, aquaphor, desitin,
  bottle nipple, burp cloth, baby pouch, baby snack, baby tylenol, infant tylenol,
  gripe water, gas drop, baby vitamin, baby toothbrush, baby toothpaste, diaper pail,
  baby wash, baby shampoo, baby lotion, formula, diaper, wipes, pullup, training pants,
  diaper cream, baby food pouch, infant cereal, rice cereal, baby oatmeal, nipple,
  bottle brush, diaper bag, swim diaper, overnight diaper, newborn diaper, baby oil,
  baby powder, petroleum jelly, baby sunscreen, baby detergent
`)

define('Personal Care & Health', `
  shampoo, conditioner, body wash, bar soap, hand soap, soap, lotion, body lotion,
  toothpaste, toothbrush, dental floss, floss, mouthwash, deodorant, antiperspirant,
  razor, razor blade, shaving cream, shaving gel, cotton ball, cotton swab, q tip,
  qtip, band aid, bandaid, bandage, vitamin, multivitamin, ibuprofen, advil, tylenol,
  acetaminophen, aspirin, allergy medicine, claritin, zyrtec, benadryl, cold medicine,
  cough drop, sunscreen, chapstick, lip balm, face wash, facial cleanser, moisturizer,
  contact solution, pad, panty liner, tampon, feminine pad, hair tie, comb, hairbrush,
  nail clipper, tweezers, thermometer, tums, antacid, pepto, hydrogen peroxide,
  rubbing alcohol, neosporin, hair gel, hair spray, mousse, dry shampoo, makeup wipe,
  makeup remover, hand sanitizer, sanitizer, aloe, eye drop, nasal spray, saline spray,
  dayquil, nyquil, mucinex, vitamin d, vitamin c, probiotic, melatonin, floss pick,
  first aid, gauze, medical tape, insect repellent, bug spray, body wash, shampoo,
  conditioner, lotion, deodorant, toothpaste, toothbrush, sunscreen, lip balm,
  face moisturizer, hand soap, bar soap, razor, shaving cream, cotton swab, bandage,
  pain reliever, allergy pill, cough medicine, throat lozenge, prenatal vitamin,
  contact lens solution, feminine hygiene, menstrual pad, hair gel, dry shampoo,
  face wipe, hand sanitizer, aquaphor, vaseline, gold bond, foot cream, eye drops
`)

define('Household & Cleaning', `
  paper towel, toilet paper, tissue, facial tissue, napkin, paper napkin, paper plate,
  paper bowl, paper cup, plastic cup, plastic fork, plastic spoon, trash bag, garbage bag,
  ziploc, storage bag, sandwich bag, freezer bag, aluminum foil, foil, plastic wrap,
  wax paper, parchment paper, dish soap, dishwasher pod, dishwasher detergent,
  laundry detergent, detergent, laundry pod, fabric softener, dryer sheet, bleach, sponge,
  all purpose cleaner, glass cleaner, bathroom cleaner, toilet bowl cleaner, disinfectant,
  disinfecting wipe, clorox wipe, lysol wipe, mop, swiffer, vacuum bag, light bulb,
  battery, candle, air freshener, magic eraser, stain remover, coffee filter, air filter,
  trash liner, charcoal, lighter fluid, match, ant spray, wasp spray, dish towel,
  sponge, scrubber, steel wool, compost bag, gallon bag, quart bag, snack bag, slider bag,
  paper towel, toilet paper, tissue, napkin, paper plate, trash bag, aluminum foil,
  plastic wrap, dish soap, laundry detergent, dryer sheet, bleach, sponge, cleaner,
  disinfecting wipe, light bulb, battery, aa battery, aaa battery, coffee filter,
  parchment paper, wax paper, freezer bag, sandwich bag, garbage bag, kitchen bag,
  dishwasher pod, fabric softener, all purpose cleaner, glass cleaner, toilet cleaner,
  air freshener, stain remover, barkeepers friend, drain cleaner, broom, paper straw,
  plastic utensil, foil pan, food storage, cling wrap, zip bag, lawn bag, leaf bag,
  can opener, bottle opener, trash bags, toilet bowl cleaner, bathroom cleaner,
  window cleaner, floor cleaner, wood cleaner, dish sponge, scouring pad, dryer ball,
  laundry soap, dish detergent, hand dishwashing, cascade pod, trash bag, paper towels,
  toilet paper, kleenex, paper plates, plastic cups, plastic forks, ziplock, zip lock,
  saran wrap, tin foil, aluminum foil, garbage bags, lysol, clorox, windex, swiffer refill
`)

define('Pet', `
  dog food, cat food, pet food, puppy food, kitten food, dog treat, cat treat,
  cat litter, kitty litter, dog toy, cat toy, pet shampoo, dog shampoo, flea treatment,
  dog bone, rawhide, bully stick, bird seed, fish food, hamster food, rabbit food,
  pet waste bag, poop bag, dog poop bag, catnip, litter liner, dental chew, milk bone,
  puppy pad, pee pad, training pad, wet dog food, dry dog food, wet cat food, dry cat food,
  canned dog food, canned cat food, cat grass, fish flakes, dog treat, cat treat,
  cat litter, dog food, cat food, puppy food, kitten food, pet food, flea medicine,
  heartworm, pet wipe, enzyme cleaner, litter box liner, birdseed, dog biscuit,
  rawhide bone, greenies, catnip, aquarium food, guinea pig food, pet shampoo
`)

export function groceryBasePhraseCount() {
  return BASE_PHRASES.size
}

export function groceryPhraseEntries() {
  return [...PHRASE_MAP.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

export function normalizeCategory(value) {
  return CATEGORY_SET.has(value) ? value : 'Other'
}

export function groceryNameKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function isSeparatorToken(token) {
  return token === ',' || token === '\n' || token === 'and'
}

function isListMarker(token) {
  return token === '-' || token === '*' || token === '–' || token === '—'
}

function longestPhraseAt(tokens, index) {
  const available = Math.min(maxPhraseWords, tokens.length - index)
  for (let len = available; len >= 1; len -= 1) {
    const parts = []
    let blocked = false
    for (let offset = 0; offset < len; offset += 1) {
      const token = tokens[index + offset]
      if (token === ',' || token === '\n') {
        blocked = true
        break
      }
      parts.push(token)
    }
    if (blocked || parts.length !== len) continue
    const category = PHRASE_MAP.get(parts.join(' '))
    if (category) return { words: parts, category, next: index + len }
  }
  return null
}

function numberToken(token) {
  if (!token) return null
  if (NUMBER_WORDS.has(token)) return NUMBER_WORDS.get(token)
  if (/^\d+(?:\.\d+)?$/.test(token) || /^\d+\/\d+$/.test(token)) return token
  return null
}

function amountIsSingular(numText) {
  if (numText === '1') return true
  if (numText.includes('/')) {
    const [numerator, denominator] = numText.split('/').map(Number)
    if (!denominator) return false
    return numerator / denominator <= 1
  }
  const value = Number(numText)
  return Number.isFinite(value) && value <= 1
}

function displayUnit(base, numText) {
  const table = amountIsSingular(numText) ? UNIT_SINGULAR : UNIT_PLURAL
  return table[base] || base
}

function consumeAfterUnit(tokens, unitIndex) {
  let next = unitIndex + 1
  if (tokens[next] === 'of') next += 1
  if (next >= tokens.length || isSeparatorToken(tokens[next]) || isListMarker(tokens[next])) return null
  return next
}

function readQuantity(tokens, index) {
  const token = tokens[index]
  if (!token) return null

  if (token === 'half' && tokens[index + 1] === 'a' && UNIT_BASE.has(tokens[index + 2])) {
    const next = consumeAfterUnit(tokens, index + 2)
    if (!next) return null
    const base = UNIT_BASE.get(tokens[index + 2])
    return { text: `1/2 ${displayUnit(base, '1/2')}`, next }
  }

  if ((token === 'a' || token === 'an') && tokens[index + 1] === 'couple') {
    let next = index + 2
    if (tokens[next] === 'of') next += 1
    if (!tokens[next] || isSeparatorToken(tokens[next])) return null
    return { text: '2', next }
  }

  if ((token === 'a' || token === 'an') && UNIT_BASE.has(tokens[index + 1])) {
    const next = consumeAfterUnit(tokens, index + 1)
    if (!next) return null
    const base = UNIT_BASE.get(tokens[index + 1])
    return { text: `1 ${displayUnit(base, '1')}`, next }
  }

  const numeric = numberToken(token)
  if (numeric && UNIT_BASE.has(tokens[index + 1])) {
    const next = consumeAfterUnit(tokens, index + 1)
    if (!next) return null
    const base = UNIT_BASE.get(tokens[index + 1])
    return { text: `${numeric} ${displayUnit(base, numeric)}`, next }
  }

  if (NUMBERLESS_UNITS.has(token) && UNIT_BASE.has(token)) {
    const next = consumeAfterUnit(tokens, index)
    if (!next) return null
    const base = UNIT_BASE.get(token)
    return { text: `1 ${displayUnit(base, '1')}`, next }
  }

  return null
}

function readBareCount(tokens, index) {
  const numeric = numberToken(tokens[index])
  if (!numeric) return null
  if (longestPhraseAt(tokens, index)) return null
  const next = tokens[index + 1]
  if (!next || isSeparatorToken(next) || isListMarker(next) || UNIT_BASE.has(next)) return null
  return { text: numeric, next: index + 1 }
}

function startsQuantity(tokens, index) {
  return Boolean(readQuantity(tokens, index) || readBareCount(tokens, index))
}

function readLoose(tokens, index) {
  const words = []
  let cursor = index
  while (cursor < tokens.length && !isSeparatorToken(tokens[cursor]) && !isListMarker(tokens[cursor])) {
    if (words.length && startsQuantity(tokens, cursor)) break
    const phrase = longestPhraseAt(tokens, cursor)
    if (phrase && words.length) {
      words.push(...phrase.words)
      cursor = phrase.next
      break
    }
    words.push(tokens[cursor])
    cursor += 1
  }
  return { words, next: cursor }
}

function readItem(tokens, index) {
  const phrase = longestPhraseAt(tokens, index)
  if (phrase) return { qty: null, words: phrase.words, next: phrase.next }

  const quantity = readQuantity(tokens, index)
  if (quantity) {
    const after = longestPhraseAt(tokens, quantity.next) || readLoose(tokens, quantity.next)
    if (after?.words?.length) return { qty: quantity.text, words: after.words, next: after.next }
  }

  const count = readBareCount(tokens, index)
  if (count) {
    const after = longestPhraseAt(tokens, count.next) || readLoose(tokens, count.next)
    if (after?.words?.length) return { qty: count.text, words: after.words, next: after.next }
  }

  const loose = readLoose(tokens, index)
  if (loose.words.length) return { qty: null, words: loose.words, next: loose.next }
  return null
}

export function tokenizeGroceryText(text) {
  const prepared = String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[•·▪◦]/g, '\n')
    .replace(/&/g, ' and ')
    .replace(/\b(?:two|2)\s*percent\b/g, '2%')
    .replace(/(^|\n)\s*(?:[-*–—]+|\d+[.)])\s+/g, '$1')
    .replace(/([a-z0-9])-([a-z0-9])/g, '$1 $2')
    .replace(/[,;]/g, ' , ')
    .replace(/\n+/g, ' \n ')

  return prepared
    .split(/\s+/)
    .map((token) => token.replace(/^[^a-z0-9%/]+|[^a-z0-9%/]+$/g, ''))
    .filter(Boolean)
}

function titleCase(phrase) {
  return phrase.split(' ').map((word, index) => {
    if (word === 'bbq') return 'BBQ'
    if (/[\d%]/.test(word)) return word
    if (index > 0 && SMALL_WORDS.has(word)) return word
    return word.charAt(0).toUpperCase() + word.slice(1)
  }).join(' ')
}

function tokensForCategory(name) {
  const tokens = tokenizeGroceryText(name).filter((token) => token !== ',' && token !== '\n')
  // "can opener" and "2% milk" are phrases that start with a quantity-looking token.
  if (longestPhraseAt(tokens, 0)) return tokens
  const quantity = readQuantity(tokens, 0) || readBareCount(tokens, 0)
  return quantity ? tokens.slice(quantity.next) : tokens
}

export function categorizeGrocery(name) {
  const tokens = tokensForCategory(name)
  if (!tokens.length) return 'Other'
  if (LEADING_CATEGORY.has(tokens[0]) && (tokens.length > 1 || LEADING_CATEGORY.has(tokens[0]))) {
    return LEADING_CATEGORY.get(tokens[0])
  }
  let best = null
  for (let index = 0; index < tokens.length; index += 1) {
    const match = longestPhraseAt(tokens, index)
    if (!match) continue
    const better = !best
      || match.words.length > best.length
      || (match.words.length === best.length && index >= best.index)
    if (better) best = { length: match.words.length, index, category: match.category }
  }
  return best ? best.category : 'Other'
}

function toGroceryItem({ qty, words }) {
  const cleaned = []
  for (const word of words) {
    if ((word === 'a' || word === 'an' || word === 'of') && cleaned.length === 0) continue
    cleaned.push(word)
  }
  if (!cleaned.length) return null
  const titled = titleCase(cleaned.join(' '))
  const name = qty ? `${qty} ${titled}` : titled
  return { name, category: categorizeGrocery(name) }
}

export function dedupeGroceryItems(items) {
  const result = []
  for (const item of items || []) {
    const key = groceryNameKey(item?.name)
    if (!key) continue
    const url = item.url || null
    if (result.some((row) => groceryNameKey(row.name) === key && (row.url || null) === url)) continue
    if (!url) {
      if (result.some((row) => groceryNameKey(row.name) === key)) continue
    } else {
      const bare = result.find((row) => groceryNameKey(row.name) === key && !row.url)
      if (bare) {
        bare.url = url
        continue
      }
    }
    const next = { name: item.name, category: normalizeCategory(item.category) }
    if (url) next.url = url
    result.push(next)
  }
  return result
}

function parseGroceryParts(text) {
  const tokens = tokenizeGroceryText(text)
  const raw = []
  let index = 0
  let guard = 0
  while (index < tokens.length && guard < tokens.length + 8) {
    guard += 1
    while (index < tokens.length && (isSeparatorToken(tokens[index]) || isListMarker(tokens[index]))) {
      index += 1
    }
    if (index >= tokens.length) break
    const item = readItem(tokens, index)
    if (!item || item.next <= index) {
      index += 1
      continue
    }
    const grocery = toGroceryItem(item)
    if (grocery) raw.push(grocery)
    index = item.next
  }
  return raw
}

function parseLineWithLink(line) {
  const { text, url } = stripProductUrls(line)
  const items = parseGroceryParts(text)
  if (!items.length) {
    if (!url) return []
    return [{ name: nameForLinkOnly(url), category: 'Other', url }]
  }
  if (url) {
    const last = items.length - 1
    items[last] = { ...items[last], url }
  }
  return items
}

export function parseGroceryText(text) {
  const source = String(text || '')
  if (!/https?:\/\//i.test(source)) return dedupeGroceryItems(parseGroceryParts(source))
  const raw = []
  for (const line of source.split(/\r?\n/)) raw.push(...parseLineWithLink(line))
  return dedupeGroceryItems(raw)
}

export function groupByCategory(items) {
  const buckets = new Map(GROCERY_CATEGORIES.map((category) => [category, []]))
  for (const item of items || []) {
    const category = normalizeCategory(item?.category)
    buckets.get(category).push(item)
  }
  return GROCERY_CATEGORIES
    .filter((category) => buckets.get(category).length)
    .map((category) => ({ category, items: buckets.get(category) }))
}

function sameOpenItem(existing, candidate) {
  if (groceryNameKey(existing?.name) !== groceryNameKey(candidate?.name)) return false
  if (existing?.url && candidate?.url && existing.url !== candidate.url) return false
  return true
}

export function partitionNewGroceryItems(candidates, existingItems) {
  const open = (existingItems || []).filter((item) => item && !item.checked)
  const fresh = []
  const skipped = []
  for (const item of candidates || []) {
    const key = groceryNameKey(item?.name)
    if (!key) continue
    if ([...open, ...fresh].some((row) => sameOpenItem(row, item))) skipped.push(item)
    else fresh.push(item)
  }
  return { fresh, skipped }
}
