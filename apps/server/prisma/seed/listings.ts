// Seed catalog (07-02, D-10/D-11) — PLAIN DATA ONLY: no imports, no side effects at
// module import time. This file is the D-10 review artifact: the user reads every
// title/description/price BEFORE the seeder ever runs against live Neon (the real run
// waits for plan 07-05, after the D-08 photo handoff fills seed/photos/).
//
// Bounds (SP-8): every row stays inside the shared create-contract
// (packages/shared/src/schemas/listing.ts is the SOLE owner of the value sets) —
// title 1-80, description 1-2000, price INTEGER PAISE 0-999999900 (₹0 renders "Free"),
// 1-8 photos. seed-data.test.ts parses every row against the shared schemas.
//
// Slugs: slugify(title) + "-" + a FIXED unique 8-hex suffix per entry — the same output
// shape as listing.service generateSlug, but deterministic, so re-seed idempotency keys
// on the slug (the seeder's findFirst({ where: { slug } }) guard).
//
// Status sprinkle (D-11): 32 AVAILABLE, 4 RESERVED, 4 SOLD, NO ARCHIVED rows (an
// ARCHIVED row is invisible in the anonymous feed and only stamps a seller grid).
//
// photoFiles: relative paths under apps/server/prisma/seed/photos/ (gitignored — D-08:
// user-local binaries, never committed). `hero: true` marks the user's real
// photographed items (D-08 mixed photo source); `hero: false` entries use
// product-style photos. The flag is review metadata for the D-10/D-08 handoff — the
// seeder uploads whatever file each path resolves to.

export type SeedListingStatus = "AVAILABLE" | "RESERVED" | "SOLD";

export type SeedListing = {
  slug: string;
  title: string;
  description: string;
  category:
    | "CYCLES"
    | "TEXTBOOKS"
    | "ROOM_ESSENTIALS"
    | "COOLERS_FANS"
    | "ELECTRONICS"
    | "LAB_GEAR"
    | "SPORTS"
    | "TICKETS_EVENTS"
    | "MISC";
  price: number; // integer paise — ₹450 = 45000; ₹0 renders "Free"
  condition: "NEW" | "LIKE_NEW" | "GOOD" | "FAIR";
  negotiable: boolean;
  hostel: "BH1" | "BH2" | "BH3" | "BH4" | "GH";
  status: SeedListingStatus;
  sellerEmail: string;
  photoFiles: string[];
  hero: boolean;
};

export const SEED_LISTINGS: SeedListing[] = [
  // --- Hero listings (D-08): the user's real photographed items ---
  {
    slug: "hero-sprint-pro-cycle-26t-single-speed-3f9a1c7e",
    title: "Hero Sprint Pro cycle 26T single speed",
    description:
      "My own cycle, used for two years of daily BH1-to-academic-block runs. Recently serviced, chain oiled, tyres hold air well. Brakes work fine. Selling because I am graduating and cannot take it home. Come take a test ride around the BH1 quad.",
    category: "CYCLES",
    price: 320000, // ₹3,200
    condition: "GOOD",
    negotiable: true,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller01@seed.invalid",
    photoFiles: [
      "photos/hero-1-cycle-main.jpg",
      "photos/hero-1-cycle-side.jpg",
    ],
    hero: true,
  },
  {
    slug: "cormen-introduction-to-algorithms-3rd-edition-b24d8e05",
    title: "Cormen Introduction to Algorithms 3rd edition",
    description:
      "The CS201/CS301 staple. Third edition hardcover, minimal highlighting, binding intact. I passed DAA using this alone. Includes my handwritten index of important pages for end-sems — free with the book.",
    category: "TEXTBOOKS",
    price: 45000, // ₹450
    condition: "GOOD",
    negotiable: true,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller02@seed.invalid",
    photoFiles: [
      "photos/hero-2-books-main.jpg",
      "photos/hero-2-books-spine.jpg",
    ],
    hero: true,
  },
  {
    slug: "symphony-personal-air-cooler-with-trolley-7c1f4a92",
    title: "Symphony personal air cooler with trolley",
    description:
      "Lifesaver for the Jaipur April-May block. Personal size, fits beside a hostel bed, trolley wheels make it easy to shift during room changes. Honeycomb pads cleaned at the start of last summer. Selling because my roommate and I are splitting a bigger one.",
    category: "COOLERS_FANS",
    price: 280000, // ₹2,800
    condition: "GOOD",
    negotiable: true,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller03@seed.invalid",
    photoFiles: ["photos/hero-3-cooler-main.jpg"],
    hero: true,
  },
  {
    slug: "study-table-lamp-with-warm-white-led-e5830d16",
    title: "Study table lamp with warm white LED",
    description:
      "Warm-white LED lamp, three brightness levels, USB powered. Bought it in first year, barely used since I switched to the hostel corridor light routine. Perfect for late-night reading without disturbing a sleeping roommate.",
    category: "ELECTRONICS",
    price: 35000, // ₹350
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller04@seed.invalid",
    photoFiles: ["photos/hero-4-lamp-main.jpg"],
    hero: true,
  },
  {
    slug: "sg-cricket-bat-full-size-with-grip-9a4e2b78",
    title: "SG cricket bat full size with grip",
    description:
      "Full-size SG bat, Kashmir willow, well-knocked in. Used it for three inter-hostel seasons including the D-summer final. Fresh grip added last month. Selling only because my junior cousin is getting a new one from home.",
    category: "SPORTS",
    price: 150000, // ₹1,500
    condition: "GOOD",
    negotiable: true,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller01@seed.invalid",
    photoFiles: ["photos/hero-5-bat-main.jpg", "photos/hero-5-bat-grip.jpg"],
    hero: true,
  },
  {
    slug: "mattress-6x3-inch-foam-with-cover-d07b5c33",
    title: "Mattress 6x3 inch foam with cover",
    description:
      "Hostel-size foam mattress, 6ft by 3ft, with a removable washable cover. Two years old but always used with a bedsheet over the cover. No sagging in the middle. Selling at move-out price — collect from GH by Friday.",
    category: "ROOM_ESSENTIALS",
    price: 120000, // ₹1,200
    condition: "FAIR",
    negotiable: true,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller04@seed.invalid",
    photoFiles: ["photos/hero-6-mattress-main.jpg"],
    hero: true,
  },

  // --- Textbooks ---
  {
    slug: "higher-engineering-mathematics-b-s-grewal-44th-edition-1e6c9f40",
    title: "Higher Engineering Mathematics B S Grewal 44th edition",
    description:
      "The one math book every LNMIIT branch ends up needing. 44th edition, clean pages, a few pencil marks in the Laplace chapter. Cheaper than the campus photocopy set over four semesters.",
    category: "TEXTBOOKS",
    price: 60000, // ₹600
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller06@seed.invalid",
    photoFiles: ["photos/textbooks-02.jpg"],
    hero: false,
  },
  {
    slug: "tanenbaum-computer-networks-5th-edition-8b3a72d5",
    title: "Tanenbaum Computer Networks 5th edition",
    description:
      "CN course reference, 5th edition. Covers the full syllabus including the socket programming chapter we used for the lab. A senior marked the exam-relevant sections — those pencil ticks are gold.",
    category: "TEXTBOOKS",
    price: 55000, // ₹550
    condition: "GOOD",
    negotiable: true,
    hostel: "BH4",
    status: "RESERVED",
    sellerEmail: "seller07@seed.invalid",
    photoFiles: ["photos/textbooks-03.jpg"],
    hero: false,
  },
  {
    slug: "galvin-operating-system-concepts-10th-edition-f49d2c6a",
    title: "Galvin Operating System Concepts 10th edition",
    description:
      "Dinosaur book, 10th edition. Purchased new last year, spine barely cracked. End-sem questions came straight out of the scheduling and deadlock chapters. Selling because the course is over and I need shelf space.",
    category: "TEXTBOOKS",
    price: 50000, // ₹500
    condition: "GOOD",
    negotiable: false,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller08@seed.invalid",
    photoFiles: ["photos/textbooks-04.jpg"],
    hero: false,
  },
  {
    slug: "morris-mano-digital-design-6th-edition-5e81b0d7",
    title: "Morris Mano Digital Design 6th edition",
    description:
      "Digital design classic, 6th edition. Cover has a torn corner from hostel shelf life but every page is intact. K-map practice sections unmarked. Sold within the family — handing it to a second-year at the start of the term.",
    category: "TEXTBOOKS",
    price: 40000, // ₹400
    condition: "FAIR",
    negotiable: true,
    hostel: "BH2",
    status: "SOLD",
    sellerEmail: "seller09@seed.invalid",
    photoFiles: ["photos/textbooks-05.jpg"],
    hero: false,
  },
  {
    slug: "signals-and-systems-oppenheim-2nd-edition-c2749e3b",
    title: "Signals and Systems Oppenheim 2nd edition",
    description:
      "Signals and Systems, Oppenheim 2nd edition. The solved examples in chapters 2 and 7 match the EC201 tutorial pattern closely. Clean copy, no torn pages. Price firm — this book sells itself every semester.",
    category: "TEXTBOOKS",
    price: 52000, // ₹520
    condition: "GOOD",
    negotiable: false,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller04@seed.invalid",
    photoFiles: ["photos/textbooks-06.jpg"],
    hero: false,
  },
  {
    slug: "engineering-mechanics-statics-hibbeler-14th-edition-6d0f83aa",
    title: "Engineering Mechanics Statics Hibbeler 14th edition",
    description:
      "First-year mechanics text, Hibbeler 14th edition in SI units. Barely used — I took the mechanics elective route instead. As close to new as a used book gets. Ideal for the B101/B102 first-year set.",
    category: "TEXTBOOKS",
    price: 48000, // ₹480
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller03@seed.invalid",
    photoFiles: ["photos/textbooks-07.jpg"],
    hero: false,
  },

  // --- Cycles ---
  {
    slug: "bsa-ladybird-shine-24t-girls-cycle-a9517c24",
    title: "BSA Ladybird Shine 24T girls cycle",
    description:
      "BSA Ladybird 24T, single speed, ideal for the campus loop. Ridden mostly between GH and the academic block, so genuinely low kilometres. Basket included. Serviced at the cycle shop outside the main gate last month.",
    category: "CYCLES",
    price: 220000, // ₹2,200
    condition: "GOOD",
    negotiable: true,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller02@seed.invalid",
    photoFiles: ["photos/cycles-02.jpg", "photos/cycles-02b.jpg"],
    hero: false,
  },
  {
    slug: "firefox-target-26t-cycle-with-disc-brake-3b8e5f61",
    title: "Firefox Target 26T cycle with disc brake",
    description:
      "Firefox Target 26T with front disc brake and 21-speed Shimano gears. Bought new in second year, ridden for one and a half years. One buyer has already viewed it and is deciding — first come first served if they pass.",
    category: "CYCLES",
    price: 550000, // ₹5,500
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH4",
    status: "RESERVED",
    sellerEmail: "seller07@seed.invalid",
    photoFiles: ["photos/cycles-03.jpg"],
    hero: false,
  },
  {
    slug: "avon-cycles-26t-with-basket-and-lock-7d2a4098",
    title: "Avon cycles 26T with basket and lock",
    description:
      "No-frills Avon 26T with a front basket and a chained lock included. Honest workhorse — three years of daily use, some rust spots on the carrier but everything mechanical works. Cheapest working cycle on this page.",
    category: "CYCLES",
    price: 180000, // ₹1,800
    condition: "FAIR",
    negotiable: true,
    hostel: "BH2",
    status: "AVAILABLE",
    sellerEmail: "seller05@seed.invalid",
    photoFiles: ["photos/cycles-04.jpg"],
    hero: false,
  },
  {
    slug: "hercules-roadeo-a50-21-speed-gears-e1c6b775",
    title: "Hercules Roadeo A50 21 speed gears",
    description:
      "Hercules Roadeo A50, 21-speed. The gear index was tuned at the shop two weeks ago. Tyres are chunky and handle the NE-side speed breakers well. Gone — sold to a first-year the same evening I posted it.",
    category: "CYCLES",
    price: 420000, // ₹4,200
    condition: "GOOD",
    negotiable: true,
    hostel: "BH1",
    status: "SOLD",
    sellerEmail: "seller08@seed.invalid",
    photoFiles: ["photos/cycles-05.jpg"],
    hero: false,
  },

  // --- Room essentials ---
  {
    slug: "study-table-with-chair-wooden-94fa3d02",
    title: "Study table with chair wooden",
    description:
      "Compact wooden study table with a matching chair, the kind that fits at the foot of a hostel bed. One drawer, one open shelf. Must go before semester end — I am flying home and the airlines are not cooperating.",
    category: "ROOM_ESSENTIALS",
    price: 150000, // ₹1,500
    condition: "GOOD",
    negotiable: true,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller06@seed.invalid",
    photoFiles: ["photos/room-essentials-02.jpg"],
    hero: false,
  },
  {
    slug: "storage-shelves-4-tier-plastic-58d0e947",
    title: "Storage shelves 4 tier plastic",
    description:
      "Four-tier plastic storage rack, tool-free assembly, breaks down into flat panels for shifting. Held my entire book and jar collection for two years. One tier has a small crack but bears load fine.",
    category: "ROOM_ESSENTIALS",
    price: 65000, // ₹650
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller02@seed.invalid",
    photoFiles: ["photos/room-essentials-03.jpg"],
    hero: false,
  },
  {
    slug: "cotton-pillows-pair-with-covers-b6a1c588",
    title: "Cotton pillows pair with covers",
    description:
      "Pair of cotton bed pillows with zip covers, washed and sun-dried last week. Bought extra when my parents visited and never needed both. Fluff is intact — not the flattened hostel-issue kind.",
    category: "ROOM_ESSENTIALS",
    price: 30000, // ₹300
    condition: "NEW",
    negotiable: false,
    hostel: "BH4",
    status: "AVAILABLE",
    sellerEmail: "seller07@seed.invalid",
    photoFiles: ["photos/room-essentials-04.jpg"],
    hero: false,
  },
  {
    slug: "curtains-dark-blue-pair-7-feet-0f7d34be",
    title: "Curtains dark blue pair 7 feet",
    description:
      "Dark blue curtains, 7 feet, pair with rings. They made the afternoon nap possible in a sun-facing room. Washed and folded. Hooks included if you need them.",
    category: "ROOM_ESSENTIALS",
    price: 25000, // ₹250
    condition: "GOOD",
    negotiable: true,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller01@seed.invalid",
    photoFiles: ["photos/room-essentials-05.jpg"],
    hero: false,
  },
  {
    slug: "plastic-bucket-mug-set-of-6-c9452a1f",
    title: "Plastic bucket mug set of 6",
    description:
      "Bathroom set: two buckets, two mugs, one large water drum and one stool — the full fresher kit in one go. Bought separately last year, selling as a single set. All pieces intact, no cracks.",
    category: "ROOM_ESSENTIALS",
    price: 20000, // ₹200
    condition: "NEW",
    negotiable: false,
    hostel: "BH2",
    status: "AVAILABLE",
    sellerEmail: "seller05@seed.invalid",
    photoFiles: ["photos/room-essentials-06.jpg"],
    hero: false,
  },

  // --- Coolers & fans ---
  {
    slug: "usha-table-fan-high-speed-400mm-6e8b90d4",
    title: "Usha table fan high speed 400mm",
    description:
      "Usha high-speed table fan, 400mm sweep. The May survival tool. Oscillation works, speed regulator works, motor is quiet. Selling because my room finally got a cooler and two fans is a crowd.",
    category: "COOLERS_FANS",
    price: 85000, // ₹850
    condition: "GOOD",
    negotiable: true,
    hostel: "BH4",
    status: "AVAILABLE",
    sellerEmail: "seller09@seed.invalid",
    photoFiles: ["photos/coolers-fans-02.jpg"],
    hero: false,
  },
  {
    slug: "bajaj-personal-cooler-36l-with-ice-chamber-2a3f67cc",
    title: "Bajaj personal cooler 36L with ice chamber",
    description:
      "Bajaj 36L personal cooler with the top ice chamber. Used one summer, pads are fine, pump works. Threw in a spare honeycomb pad. Selling at move-out price — pick up from BH2 any evening after 6.",
    category: "COOLERS_FANS",
    price: 350000, // ₹3,500
    condition: "LIKE_NEW",
    negotiable: true,
    hostel: "BH2",
    status: "AVAILABLE",
    sellerEmail: "seller05@seed.invalid",
    photoFiles: ["photos/coolers-fans-03.jpg"],
    hero: false,
  },
  {
    slug: "rechargeable-table-fan-with-led-light-d54e1b83",
    title: "Rechargeable table fan with LED light",
    description:
      "Rechargeable table fan with a built-in LED panel — got me through the hostel power cuts in the May outages. Runs about four hours on battery. Charging cable included. Selling since I am off-campus next term.",
    category: "COOLERS_FANS",
    price: 120000, // ₹1,200
    condition: "GOOD",
    negotiable: false,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller04@seed.invalid",
    photoFiles: ["photos/coolers-fans-04.jpg"],
    hero: false,
  },

  // --- Electronics ---
  {
    slug: "casio-fx-991ex-classwiz-scientific-calculator-89c0f256",
    title: "Casio fx-991EX ClassWiz scientific calculator",
    description:
      "Casio fx-991EX ClassWiz — the allowed calculator for most departmental exams. Matrix, vector and spreadsheet modes all working. Sliding case included, solar assist works. The exam-hall essential, barely used outside mid-sems.",
    category: "ELECTRONICS",
    price: 95000, // ₹950
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller08@seed.invalid",
    photoFiles: ["photos/electronics-02.jpg", "photos/electronics-02b.jpg"],
    hero: false,
  },
  {
    slug: "boat-rockerz-bluetooth-headphones-41b7d9aa",
    title: "boAt Rockerz Bluetooth headphones",
    description:
      "boAt Rockerz over-ear Bluetooth headphones. Battery still lasts the advertised 10 hours. Ear cushions uncracked. Selling because I moved to TWS earbuds for the gym. No box, but the charging cable is included.",
    category: "ELECTRONICS",
    price: 130000, // ₹1,300
    condition: "GOOD",
    negotiable: true,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller06@seed.invalid",
    photoFiles: ["photos/electronics-03.jpg"],
    hero: false,
  },
  {
    slug: "mi-power-bank-20000mah-fast-charge-f03e6871",
    title: "Mi power bank 20000mAh fast charge",
    description:
      "Mi 20000mAh power bank with 18W fast charge. Two USB outputs, charges a phone about four times on one fill. Carried it through two fests and every trip home. Selling because I upgraded to a smaller one.",
    category: "ELECTRONICS",
    price: 110000, // ₹1,100
    condition: "GOOD",
    negotiable: false,
    hostel: "BH4",
    status: "AVAILABLE",
    sellerEmail: "seller07@seed.invalid",
    photoFiles: ["photos/electronics-04.jpg"],
    hero: false,
  },
  {
    slug: "logitech-b100-wired-mouse-7a94c2e5",
    title: "Logitech B100 wired mouse",
    description:
      "Logitech B100 wired mouse — the reliable lab-partner of mice. No battery worries, no pairing drama, works with every laptop in the labs. Barely used since I got a wireless one as a gift.",
    category: "ELECTRONICS",
    price: 35000, // ₹350
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller02@seed.invalid",
    photoFiles: ["photos/electronics-05.jpg"],
    hero: false,
  },
  {
    slug: "dell-wired-keyboard-and-mouse-combo-3cd5f80b",
    title: "Dell wired keyboard and mouse combo",
    description:
      "Dell wired keyboard and mouse combo, USB. Used one semester for the placement-season coding practice setup. Keys crisp, no shiny WASD. Sold as a pair only. Buyer picked it up for a desktop build in the hostel dayroom.",
    category: "ELECTRONICS",
    price: 70000, // ₹700
    condition: "GOOD",
    negotiable: true,
    hostel: "BH2",
    status: "SOLD",
    sellerEmail: "seller05@seed.invalid",
    photoFiles: ["photos/electronics-06.jpg"],
    hero: false,
  },

  // --- Lab gear ---
  {
    slug: "digital-multimeter-with-probes-and-case-b8512e69",
    title: "Digital multimeter with probes and case",
    description:
      "Digital multimeter with continuity, diode and hFE modes, rubber case and a spare pair of probes. Bought for the EC lab kit, outlived the course. Every electronics junior should own one of these before their first project.",
    category: "LAB_GEAR",
    price: 80000, // ₹800
    condition: "GOOD",
    negotiable: true,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller03@seed.invalid",
    photoFiles: ["photos/lab-gear-01.jpg"],
    hero: false,
  },
  {
    slug: "soldering-iron-25w-with-stand-and-solder-wire-e97a4d30",
    title: "Soldering iron 25W with stand and solder wire",
    description:
      "25W soldering iron with a metal stand, half a spool of 60/40 solder wire and a small tube of flux. Heats evenly, tip still clean. Perfect starter kit for the robotics club projects and lab sign-offs.",
    category: "LAB_GEAR",
    price: 60000, // ₹600
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller08@seed.invalid",
    photoFiles: ["photos/lab-gear-02.jpg"],
    hero: false,
  },
  {
    slug: "breadboard-kit-with-jumper-wires-set-15c8a7f2",
    title: "Breadboard kit with jumper wires set",
    description:
      "One full-size breadboard, one half-size, plus a 65-piece jumper wire bundle. Kept in the original box between labs. The half board still has the sticky back unpeeled. Cheaper than the two boards alone at the hobby shop.",
    category: "LAB_GEAR",
    price: 45000, // ₹450
    condition: "NEW",
    negotiable: false,
    hostel: "GH",
    status: "AVAILABLE",
    sellerEmail: "seller02@seed.invalid",
    photoFiles: ["photos/lab-gear-03.jpg"],
    hero: false,
  },
  {
    slug: "arduino-uno-r3-compatible-board-with-cable-6b0d491c",
    title: "Arduino Uno R3 compatible board with cable",
    description:
      "Uno R3 compatible board with the USB cable. Bootloader works, all pins tested after the line-follower project. Some header residue from shield pins but functionally flawless. On hold for a club junior until Thursday.",
    category: "LAB_GEAR",
    price: 75000, // ₹750
    condition: "GOOD",
    negotiable: true,
    hostel: "BH4",
    status: "RESERVED",
    sellerEmail: "seller09@seed.invalid",
    photoFiles: ["photos/lab-gear-04.jpg"],
    hero: false,
  },

  // --- Sports ---
  {
    slug: "yonex-badminton-racket-with-cover-a2f6e384",
    title: "Yonex badminton racket with cover",
    description:
      "Yonex aluminium badminton racket, strung at 22 lbs, with the original cover. Restrung once. A buyer messaged about it — keeping it reserved till their hostel-day trial this weekend, message me if you want to be next in line.",
    category: "SPORTS",
    price: 110000, // ₹1,100
    condition: "GOOD",
    negotiable: true,
    hostel: "GH",
    status: "RESERVED",
    sellerEmail: "seller04@seed.invalid",
    photoFiles: ["photos/sports-02.jpg", "photos/sports-02b.jpg"],
    hero: false,
  },
  {
    slug: "football-size-5-match-ball-d19c7b50",
    title: "Football size 5 match ball",
    description:
      "Size 5 match football, machine-stitched. Held air through a full intrazonal season. Some turf scuffs, no punctures. Selling since the team issued me a new one this season.",
    category: "SPORTS",
    price: 65000, // ₹650
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller01@seed.invalid",
    photoFiles: ["photos/sports-03.jpg"],
    hero: false,
  },
  {
    slug: "table-tennis-racket-pair-with-3-balls-4e3a08fd",
    title: "Table tennis racket pair with 3 balls",
    description:
      "Pair of table tennis rackets with three 40mm balls — the common-room starter set. Rubber grips fresh, edges taped. Selling because my doubles partner graduated and the new partner brings his own.",
    category: "SPORTS",
    price: 55000, // ₹550
    condition: "GOOD",
    negotiable: true,
    hostel: "BH3",
    status: "AVAILABLE",
    sellerEmail: "seller06@seed.invalid",
    photoFiles: ["photos/sports-04.jpg"],
    hero: false,
  },

  // --- Tickets & events ---
  {
    slug: "plinth-artist-night-pass-one-spare-92d5c617",
    title: "Plinth artist night pass one spare",
    description:
      "One spare pass for the Plinth artist night — my group bought a four-pack and one of us dropped out. Face value or best offer. Printed pass, transferable at the gate with my QR forwarding. Selling fast, message before the lineup drops.",
    category: "TICKETS_EVENTS",
    price: 40000, // ₹400
    condition: "LIKE_NEW",
    negotiable: false,
    hostel: "BH2",
    status: "AVAILABLE",
    sellerEmail: "seller05@seed.invalid",
    photoFiles: ["photos/tickets-events-01.jpg"],
    hero: false,
  },
  {
    slug: "tedx-lnmiit-attendee-kit-with-lanyard-70f4ba9e",
    title: "TEDx LNMIIT attendee kit with lanyard",
    description:
      "TEDx LNMIIT attendee kit — the notebook, pen, badge and lanyard from last season's event. Collector item for the portfolio shelf, or practical if you lost yours before the next edition. Went to the first person who messaged.",
    category: "TICKETS_EVENTS",
    price: 20000, // ₹200
    condition: "GOOD",
    negotiable: false,
    hostel: "GH",
    status: "SOLD",
    sellerEmail: "seller02@seed.invalid",
    photoFiles: ["photos/tickets-events-02.jpg"],
    hero: false,
  },

  // --- Misc ---
  {
    slug: "free-carton-boxes-for-move-out-c628d543",
    title: "Free carton boxes for move out",
    description:
      "Six sturdy carton boxes from my online orders, taped edges reinforced. Free for anyone doing the end-of-semester packing sprint. Collect from the BH1 ground floor, ask for the corner room. First come first served.",
    category: "MISC",
    price: 0, // ₹0 — renders as "Free"
    condition: "GOOD",
    negotiable: false,
    hostel: "BH1",
    status: "AVAILABLE",
    sellerEmail: "seller01@seed.invalid",
    photoFiles: ["photos/misc-01.jpg"],
    hero: false,
  },
  {
    slug: "wooden-clothes-hangers-set-of-12-27b3e9d8",
    title: "Wooden clothes hangers set of 12",
    description:
      "Twelve wooden clothes hangers with the non-slip bar. The hostel cupboards take standard hooks, these fit fine. Kept my formals crease-free for four semesters. Selling the whole set, not splitting.",
    category: "MISC",
    price: 30000, // ₹300
    condition: "GOOD",
    negotiable: true,
    hostel: "BH4",
    status: "AVAILABLE",
    sellerEmail: "seller09@seed.invalid",
    photoFiles: ["photos/misc-02.jpg"],
    hero: false,
  },
];
