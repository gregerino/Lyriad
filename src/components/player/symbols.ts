/**
 * The desk's engraved symbols, drawn on a 38-unit square. Quick mixes and pads
 * pick theirs from the name; a pad can also be given one by hand.
 */
export const SYMBOLS = {
  torg: {
    label: "Torg",
    path: "M3 16L7 7H31L35 16M5 22V33H33V22M11 33V24H18V33M23 24H29V28H23ZM3 16Q3 25 11 17Q15 24 19 17Q23 24 27 17Q35 25 35 16ZM11 16L13 7M19 16V7M27 16L25 7M19 7V2L26 4L19 6",
  },
  stop: {
    label: "Sejdel",
    path: "M7 13C1 11 4 5 9 6C11 1 17 2 19 6C26 3 28 10 24 12Q20 9 17 13Q13 10 11 15V20C11 23 7 23 7 20ZM7 22L5 32Q16 36 27 32L24 12M25 15C37 10 38 27 27 27M26 18C33 14 33 24 27 24M15 16L14 29M20 16L21 29M6 29Q15 32 26 29",
  },
  oga: {
    label: "Öga",
    path: "M2 19Q18 1 36 19Q18 37 2 19ZM12 19A7 7 0 1 0 26 19A7 7 0 1 0 12 19M19 14L21 19L19 24L17 19ZM19 2V7M7 6L10 10M31 6L28 10M19 31V36M8 31L10 28M30 31L28 28",
  },
  eld: {
    label: "Eld",
    path: "M17 35C0 30 7 16 11 12Q11 19 15 18Q22 10 17 2Q28 9 26 19Q30 18 30 13C36 25 30 34 21 35Q29 28 20 20Q20 26 16 28L14 25Q12 31 17 35Z",
  },
  strid: {
    label: "Svärd",
    path: "M7 31L13 25M4 28L10 34M8 21L17 30M10 23L26 6L34 4L32 12L15 27M17 13L11 6L4 4L6 12L12 18M22 18L28 23M18 22L23 27M21 30L30 21M25 25L31 31M28 34L34 28M28 10L13 25",
  },
  dorr: {
    label: "Dörr",
    path: "M5 34V17A14 14 0 0 1 33 17V34ZM9 34V17A10 10 0 0 1 29 17V34M14 10V34M19 7V34M24 10V17M24 26V34M9 15H17M9 28H17M22 22A2 2 0 1 0 26 22A2 2 0 1 0 22 22M17 3L18 8H20L21 3",
  },
  steg: {
    label: "Steg",
    path: "M12 4Q20 6 28 4L27 12L25 13L26 28L28 32H20L19 29L13 33H3Q1 28 8 26L15 18L14 13L12 12ZM14 13H25M11 23L16 25M14 19L19 21M3 30H11L20 26H26M32 6Q36 9 33 15M30 19V23",
  },
  klocka: {
    label: "Klocka",
    path: "M5 28Q10 24 10 15C10 2 28 2 28 15Q28 24 33 28ZM6 25H32M15 28A4 4 0 0 0 23 28M17 6Q16 1 19 2Q22 1 21 6M14 18Q14 12 17 11M4 17L6 12M34 17L32 12",
  },
  pil: {
    label: "Pil",
    path: "M5 8Q28 8 30 32L5 8ZM6 32L33 5L27 6M33 5L32 11M10 26V21L4 27L5 32L11 33L17 27H11M11 4L6 8L2 12M26 35L30 31L34 27",
  },
  blixt: {
    label: "Blixt",
    path: "M19 3H31L21 16H31L10 36L16 22H6ZM5 9L10 12M4 16L8 17M29 24L34 26M24 28L27 33",
  },
  varg: {
    label: "Varg",
    path: "M5 34L10 24L5 26L10 18L8 4L17 11L23 9L31 3L35 8L30 15L21 18L29 18L26 21L20 22L28 34M11 33L15 25L15 30L19 27L22 34M18 14L21 13M29 6L33 10M5 11L2 8M23 5L23 2",
  },
  skold: {
    label: "Sköld",
    path: "M19 3Q27 8 33 8Q34 26 19 35Q4 26 5 8Q12 8 19 3ZM19 8L28 11Q28 22 19 30Q10 22 10 11ZM19 9V30M11 16H27",
  },
  vind: {
    label: "Vind",
    path: "M2 13H22C32 13 31 2 24 4Q20 5 21 8M3 19H31C37 19 38 11 33 11M5 25H22C31 25 28 36 22 34Q18 33 19 30M7 7H14M8 31H12",
  },
  kista: {
    label: "Kista",
    path: "M3 17V12Q4 6 10 6H28Q35 6 35 13V31H3ZM3 16H16M22 16H35M16 14H22V22H16ZM9 7V31M29 7V31M3 26H9M29 26H35M19 17V19",
  },
  magi: {
    label: "Magi",
    path: "M19 2L22 15L32 19L22 22L19 36L15 22L3 19L15 15ZM7 6V12M4 9H10M30 25V33M26 29H34M30 5L32 8L30 11L28 8Z",
  },
  skog: {
    label: "Skog",
    path: "M18 2L9 16H14L6 26H16V34H21V26H30L22 16H27ZM8 10L3 20H7L2 29H11M28 9L35 20H31L36 29H27",
  },
  grotta: {
    label: "Grotta",
    path: "M2 32L7 14L18 4L29 8L36 32H26L23 20L17 17L12 24L11 32ZM7 14L13 14L18 4M29 8L25 15L31 25M5 31L10 21",
  },
  torn: {
    label: "Torn",
    path: "M8 5H13V10H17V5H21V10H25V5H30V14L27 17L29 33H9L11 17L8 14ZM11 17H27M15 33V27A4 4 0 0 1 23 27V33M19 19V22M6 33H32",
  },
  horn: {
    label: "Horn",
    path: "M5 5Q19 24 33 20L31 27Q16 34 5 5ZM6 4L3 7M30 17L34 18L32 31L28 30ZM18 17C13 30 20 37 26 30M22 11L26 5M27 14L34 10",
  },
} as const;

export type SymbolName = keyof typeof SYMBOLS;

export function isSymbolName(value: string | null): value is SymbolName {
  return value !== null && Object.hasOwn(SYMBOLS, value);
}

/** Matched against the start of each word, first hit wins. */
const KEYWORDS: [SymbolName, string[]][] = [
  ["dorr", ["dörr", "door", "port", "gate", "lås", "lock", "knack", "knock"]],
  ["steg", ["fotsteg", "steg", "footstep", "step", "spring", "gå"]],
  ["klocka", ["klocka", "klockor", "bell", "ring"]],
  ["stop", ["värdshus", "krog", "skål", "taverna", "tavern", "inn", "öl", "ale", "cheers", "bar"]],
  ["kista", ["kista", "chest", "skatt", "treasure", "mynt", "coin", "guld", "gold"]],
  ["horn", ["horn", "trumpet", "fanfar", "fanfare"]],
  ["eld", ["eld", "fire", "brand", "lägereld", "camp", "läger", "upplopp", "flamma", "explosion"]],
  ["blixt", ["åska", "blixt", "thunder", "lightning", "storm", "oväder"]],
  ["varg", ["varg", "wolf", "ulv", "morr", "growl", "best", "beast", "monster", "drake", "dragon"]],
  ["pil", ["pil", "pilskott", "arrow", "båge", "bow", "armborst"]],
  ["magi", ["magi", "magic", "spell", "besvärjelse", "trolldom", "förtroll"]],
  ["skold", ["sköld", "shield", "rustning", "armor", "block"]],
  ["strid", ["strid", "svärd", "sword", "battle", "combat", "slag", "bakhåll", "ambush", "fight", "räd", "boss"]],
  ["oga", ["spaning", "varsel", "smyg", "stealth", "mystik", "mystery", "undersök", "investigat", "scout"]],
  ["vind", ["vind", "wind", "regn", "rain", "flod", "river", "vatten", "water", "hav", "sea"]],
  ["skog", ["skog", "forest", "vildmark", "wild", "natur", "stig", "fågel", "bird", "natt", "night"]],
  ["grotta", ["grotta", "cave", "gruva", "mine", "eko", "echo", "dungeon", "mörker"]],
  ["torg", ["torg", "market", "marknad", "stad", "town", "by", "village", "folk", "crowd", "sorl"]],
  ["torn", ["torn", "tower", "borg", "castle", "slott", "ruin"]],
];

/** The symbol a name suggests, or null when it suggests none. */
export function symbolFor(name: string): SymbolName | null {
  const words = name.toLocaleLowerCase("sv").split(/[^\p{L}]+/u).filter(Boolean);
  for (const [symbol, keywords] of KEYWORDS) {
    for (const keyword of keywords) {
      // Two- and three-letter words begin too many others to match by prefix.
      const hit = keyword.length <= 3
        ? words.includes(keyword)
        : words.some((word) => word.startsWith(keyword));
      if (hit) return symbol;
    }
  }
  return null;
}
