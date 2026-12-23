/**
 * elements.js: data and helpers for the 118 elements. Shared by the periodic
 * table, the molar-mass calculator and the equation balancer, so all three
 * agree on names, symbols and atomic weights.
 *
 * Atomic weights are the IUPAC abridged standard values (g/mol); for elements
 * with no stable isotope the weight is the mass number of the longest-lived
 * isotope. Melting and boiling points are in degrees Celsius at 1 atm,
 * density is g/cm3 at 20 C (gases at 0 C), first ionisation energy is in eV,
 * atomic radius is the empirical value in pm (Slater), electronegativity is
 * on the Pauling scale.
 */

export const CATEGORIES = [
  { id: "alkali-metal", label: "Alkali metal", hue: 25 },
  { id: "alkaline-earth", label: "Alkaline earth", hue: 62 },
  { id: "transition-metal", label: "Transition metal", hue: 98 },
  { id: "post-transition", label: "Post-transition metal", hue: 140 },
  { id: "metalloid", label: "Metalloid", hue: 178 },
  { id: "nonmetal", label: "Nonmetal", hue: 215 },
  { id: "halogen", label: "Halogen", hue: 250 },
  { id: "noble-gas", label: "Noble gas", hue: 290 },
  { id: "lanthanide", label: "Lanthanide", hue: 330 },
  { id: "actinide", label: "Actinide", hue: 0 },
  { id: "unknown", label: "Unknown properties", hue: null },
];

// Rows of the standard 18-column layout. 0 is empty; -1 and -2 are the
// "57-71" and "89-103" pointers; 57-71 and 89-103 sit in the two rows below.
export const LAYOUT = [
  [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
  [3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 6, 7, 8, 9, 10],
  [11, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 14, 15, 16, 17, 18],
  [19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36],
  [37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54],
  [55, 56, -1, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86],
  [87, 88, -2, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118],
  [],
  [0, 0, -1, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71],
  [0, 0, -2, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103],
];

// symbol, name, atomic weight, category, electronegativity, melting point,
// boiling point, density, year of discovery (negative: BCE, <= -1000: antiquity), summary
const ROWS = [
  ["H","Hydrogen",1.008,"nonmetal",2.2,-259.16,-252.87,0.00008988,1766,"Hydrogen is the lightest and most abundant element in the universe, making up about 75% of all normal matter."],
  ["He","Helium",4.0026,"noble-gas",null,-272.2,-268.93,0.0001785,1868,"Helium is a colourless, odourless, tasteless, non-toxic, inert gas that heads the noble gas group."],
  ["Li","Lithium",6.94,"alkali-metal",0.98,180.5,1342,0.534,1817,"Lithium is a soft, silvery-white alkali metal. It has the lowest density of all metals."],
  ["Be","Beryllium",9.0122,"alkaline-earth",1.57,1287,2469,1.85,1798,"Beryllium is a hard, greyish metal naturally found in mineral rocks, coal, soil, and volcanic dust."],
  ["B","Boron",10.81,"metalloid",2.04,2077,4000,2.34,1808,"Boron is a metalloid element that is essential to plant growth."],
  ["C","Carbon",12.011,"nonmetal",2.55,3550,3825,2.267,-3750,"Carbon is the basis of all known life, forming the backbone of complex molecules like DNA and proteins."],
  ["N","Nitrogen",14.007,"nonmetal",3.04,-210,-195.79,0.0012506,1772,"Nitrogen makes up about 78% of Earth's atmosphere and is essential for all living organisms."],
  ["O","Oxygen",15.999,"nonmetal",3.44,-218.79,-182.95,0.001429,1774,"Oxygen is essential for respiration and makes up about 21% of Earth's atmosphere."],
  ["F","Fluorine",18.998,"halogen",3.98,-219.67,-188.12,0.001696,1886,"Fluorine is the most electronegative and reactive of all elements."],
  ["Ne","Neon",20.18,"noble-gas",null,-248.59,-246.08,0.0008999,1898,"Neon is a colourless, odourless noble gas known for its distinctive reddish-orange glow in discharge tubes."],
  ["Na","Sodium",22.99,"alkali-metal",0.93,97.79,882.94,0.971,1807,"Sodium is a soft, silvery-white, highly reactive alkali metal essential for animal life."],
  ["Mg","Magnesium",24.305,"alkaline-earth",1.31,650,1090,1.738,1755,"Magnesium is the ninth most abundant element in the universe and eighth in Earth's crust."],
  ["Al","Aluminium",26.982,"post-transition",1.61,660.32,2519,2.698,1825,"Aluminium is the most abundant metal in Earth's crust, known for its low density and corrosion resistance."],
  ["Si","Silicon",28.085,"metalloid",1.9,1414,3265,2.3296,1824,"Silicon is the second most abundant element in Earth's crust and the basis of semiconductor technology."],
  ["P","Phosphorus",30.974,"nonmetal",2.19,44.15,280.5,1.82,1669,"Phosphorus is essential for life, being a component of DNA, RNA, and ATP."],
  ["S","Sulfur",32.06,"nonmetal",2.58,115.21,444.72,2.067,-500,"Sulfur is a yellow, odourless solid that has been known since ancient times."],
  ["Cl","Chlorine",35.45,"halogen",3.16,-101.5,-34.04,0.003214,1774,"Chlorine is a yellow-green gas with a pungent, irritating odour, widely used for water purification."],
  ["Ar","Argon",39.948,"noble-gas",null,-189.34,-185.85,0.0017837,1894,"Argon is the third most abundant gas in Earth's atmosphere, making up about 1%."],
  ["K","Potassium",39.098,"alkali-metal",0.82,63.5,759,0.862,1807,"Potassium is a soft, silvery-white alkali metal that oxidises rapidly in air and reacts vigorously with water."],
  ["Ca","Calcium",40.078,"alkaline-earth",1,842,1484,1.54,1808,"Calcium is essential for living organisms, particularly for cell physiology and bones."],
  ["Sc","Scandium",44.956,"transition-metal",1.36,1541,2836,2.989,1879,"Scandium is a silvery-white metallic transition metal."],
  ["Ti","Titanium",47.867,"transition-metal",1.54,1668,3287,4.54,1791,"Titanium is known for its high strength-to-weight ratio and corrosion resistance."],
  ["V","Vanadium",50.942,"transition-metal",1.63,1910,3407,6.11,1801,"Vanadium is a hard, silvery-grey transition metal found in various minerals."],
  ["Cr","Chromium",51.996,"transition-metal",1.66,1907,2671,7.15,1797,"Chromium is a lustrous, hard metal that takes a high polish and has a high melting point."],
  ["Mn","Manganese",54.938,"transition-metal",1.55,1246,2061,7.44,1774,"Manganese is a hard, brittle, silvery metal often found in combination with iron."],
  ["Fe","Iron",55.845,"transition-metal",1.83,1538,2861,7.874,-5000,"Iron is the most common element on Earth by mass and the most widely used metal."],
  ["Co","Cobalt",58.933,"transition-metal",1.88,1495,2927,8.86,1735,"Cobalt is used in the production of high-performance alloys and as a blue pigment."],
  ["Ni","Nickel",58.693,"transition-metal",1.91,1455,2913,8.912,1751,"Nickel is a silvery-white lustrous metal with a slight golden tinge."],
  ["Cu","Copper",63.546,"transition-metal",1.9,1084.62,2560,8.96,-9000,"Copper has been used by humans for at least 10,000 years, excellent for electrical conduction."],
  ["Zn","Zinc",65.38,"transition-metal",1.65,419.53,907,7.134,1500,"Zinc is an essential trace element for humans, animals, plants, and microorganisms."],
  ["Ga","Gallium",69.723,"post-transition",1.81,29.76,2204,5.907,1875,"Gallium melts just above room temperature and is used in semiconductors."],
  ["Ge","Germanium",72.63,"metalloid",2.01,938.25,2833,5.323,1886,"Germanium is a lustrous, hard-brittle, greyish-white metalloid in the carbon group."],
  ["As","Arsenic",74.922,"metalloid",2.18,817,614,5.776,815,"Arsenic occurs in many minerals and has been known since ancient times."],
  ["Se","Selenium",78.971,"nonmetal",2.55,221,685,4.809,1817,"Selenium is an essential micronutrient for animals but toxic in large amounts."],
  ["Br","Bromine",79.904,"halogen",2.96,-7.2,58.8,3.122,1826,"Bromine is the only non-metallic element that is liquid at room temperature."],
  ["Kr","Krypton",83.798,"noble-gas",3,-157.36,-153.22,0.003733,1898,"Krypton is used in certain photographic flash lamps and high-performance light bulbs."],
  ["Rb","Rubidium",85.468,"alkali-metal",0.82,39.31,688,1.532,1861,"Rubidium is a soft, silvery-white metallic element of the alkali metal group."],
  ["Sr","Strontium",87.62,"alkaline-earth",0.95,777,1382,2.64,1790,"Strontium is named after Strontian, a village in Scotland where it was discovered."],
  ["Y","Yttrium",88.906,"transition-metal",1.22,1526,3345,4.469,1794,"Yttrium is a silvery-metallic transition metal used in making phosphors for displays."],
  ["Zr","Zirconium",91.224,"transition-metal",1.33,1855,4409,6.506,1789,"Zirconium is primarily used in nuclear reactors due to its low neutron capture."],
  ["Nb","Niobium",92.906,"transition-metal",1.6,2477,4744,8.57,1801,"Niobium is a soft, grey, ductile transition metal often found with tantalum."],
  ["Mo","Molybdenum",95.95,"transition-metal",2.16,2623,4639,10.22,1781,"Molybdenum is essential for the growth and development of most organisms."],
  ["Tc","Technetium",97,"transition-metal",1.9,2157,4265,11.5,1937,"Technetium was the first artificially produced element and is radioactive."],
  ["Ru","Ruthenium",101.07,"transition-metal",2.2,2334,4150,12.37,1844,"Ruthenium is a rare transition metal belonging to the platinum group."],
  ["Rh","Rhodium",102.91,"transition-metal",2.28,1964,3695,12.41,1803,"Rhodium is the rarest and most valuable precious metal, used in catalytic converters."],
  ["Pd","Palladium",106.42,"transition-metal",2.2,1554.9,2963,12.02,1803,"Palladium is used in catalytic converters and electronics."],
  ["Ag","Silver",107.87,"transition-metal",1.93,961.78,2162,10.501,-5000,"Silver has the highest electrical and thermal conductivity of any element."],
  ["Cd","Cadmium",112.41,"transition-metal",1.69,321.07,767,8.69,1817,"Cadmium is a soft, bluish-white metal that is chemically similar to zinc."],
  ["In","Indium",114.82,"post-transition",1.78,156.6,2072,7.31,1863,"Indium is a soft, malleable metal used in touchscreens and solar cells."],
  ["Sn","Tin",118.71,"post-transition",1.96,231.93,2602,7.287,-3500,"Tin has been used since ancient times in bronze alloys."],
  ["Sb","Antimony",121.76,"metalloid",2.05,630.63,1587,6.685,-3000,"Antimony compounds have been used for at least 5,000 years."],
  ["Te","Tellurium",127.6,"metalloid",2.1,449.51,988,6.232,1783,"Tellurium is a brittle, mildly toxic metalloid used in solar panels."],
  ["I","Iodine",126.9,"halogen",2.66,113.7,184.3,4.93,1811,"Iodine is essential for human nutrition, required for thyroid hormone synthesis."],
  ["Xe","Xenon",131.29,"noble-gas",2.6,-111.8,-108.1,0.005887,1898,"Xenon is used in flash lamps, arc lamps, and as a general anaesthetic."],
  ["Cs","Caesium",132.91,"alkali-metal",0.79,28.44,671,1.873,1860,"Caesium is used in atomic clocks, the most accurate time measurement devices."],
  ["Ba","Barium",137.33,"alkaline-earth",0.89,727,1870,3.594,1808,"Barium is a soft, silvery alkaline earth metal never found in nature as a free element."],
  ["La","Lanthanum",138.91,"lanthanide",1.1,920,3464,6.145,1839,"Lanthanum is a soft, ductile, silvery-white metal that tarnishes rapidly."],
  ["Ce","Cerium",140.12,"lanthanide",1.12,795,3443,6.77,1803,"Cerium is the most abundant of the rare earth elements."],
  ["Pr","Praseodymium",140.91,"lanthanide",1.13,931,3520,6.773,1885,"Praseodymium is a soft, silvery, malleable rare earth metal."],
  ["Nd","Neodymium",144.24,"lanthanide",1.14,1021,3074,7.007,1885,"Neodymium is used to make the strongest permanent magnets."],
  ["Pm","Promethium",145,"lanthanide",1.13,1042,3000,7.26,1945,"Promethium is a radioactive rare earth metal, the only lanthanide with no stable isotopes."],
  ["Sm","Samarium",150.36,"lanthanide",1.17,1072,1794,7.52,1879,"Samarium is used in samarium-cobalt magnets and nuclear reactor control rods."],
  ["Eu","Europium",151.96,"lanthanide",1.2,822,1529,5.243,1901,"Europium is the most reactive rare earth element, used in phosphors for displays."],
  ["Gd","Gadolinium",157.25,"lanthanide",1.2,1313,3273,7.895,1880,"Gadolinium is used as a contrast agent in MRI scans."],
  ["Tb","Terbium",158.93,"lanthanide",1.2,1356,3230,8.229,1843,"Terbium is used in green phosphors in fluorescent lamps and TV screens."],
  ["Dy","Dysprosium",162.5,"lanthanide",1.22,1412,2567,8.55,1886,"Dysprosium is used in neodymium magnets to improve high-temperature performance."],
  ["Ho","Holmium",164.93,"lanthanide",1.23,1474,2700,8.795,1878,"Holmium has the highest magnetic moment of any naturally occurring element."],
  ["Er","Erbium",167.26,"lanthanide",1.24,1529,2868,9.066,1843,"Erbium is used in fiber optic telecommunications as an amplifying medium."],
  ["Tm","Thulium",168.93,"lanthanide",1.25,1545,1950,9.321,1879,"Thulium is the second-least abundant of the lanthanides."],
  ["Yb","Ytterbium",173.05,"lanthanide",1.1,824,1196,6.965,1878,"Ytterbium is a soft, malleable, and ductile rare earth element."],
  ["Lu","Lutetium",174.97,"lanthanide",1.27,1663,3402,9.84,1907,"Lutetium is the hardest and densest of the lanthanide series."],
  ["Hf","Hafnium",178.49,"transition-metal",1.3,2233,4603,13.31,1923,"Hafnium is used in nuclear control rods due to its neutron absorption."],
  ["Ta","Tantalum",180.95,"transition-metal",1.5,3017,5458,16.654,1802,"Tantalum is highly corrosion-resistant and used in electronic capacitors."],
  ["W","Tungsten",183.84,"transition-metal",2.36,3422,5555,19.25,1783,"Tungsten has the highest melting point of all metals."],
  ["Re","Rhenium",186.21,"transition-metal",1.9,3186,5596,21.02,1925,"Rhenium is one of the rarest elements in Earth's crust."],
  ["Os","Osmium",190.23,"transition-metal",2.2,3033,5012,22.587,1803,"Osmium is the densest naturally occurring element."],
  ["Ir","Iridium",192.22,"transition-metal",2.2,2446,4428,22.42,1803,"Iridium is the most corrosion-resistant metal known."],
  ["Pt","Platinum",195.08,"transition-metal",2.28,1768.3,3825,21.46,1735,"Platinum is a dense, malleable, ductile precious metal used in catalytic converters."],
  ["Au","Gold",196.97,"transition-metal",2.54,1064.18,2856,19.282,-6000,"Gold has been valued for its beauty since ancient times and is used in jewelry and electronics."],
  ["Hg","Mercury",200.59,"transition-metal",2,-38.83,356.73,13.5336,-1500,"Mercury is the only metallic element that is liquid at standard conditions."],
  ["Tl","Thallium",204.38,"post-transition",1.62,304,1473,11.85,1861,"Thallium is a soft grey metal that resembles tin but discolours when exposed to air."],
  ["Pb","Lead",207.2,"post-transition",2.33,327.46,1749,11.342,-7000,"Lead has been used since ancient times for pipes, paint, and batteries."],
  ["Bi","Bismuth",208.98,"post-transition",2.02,271.4,1564,9.807,1753,"Bismuth is the most naturally diamagnetic element and has low toxicity."],
  ["Po","Polonium",209,"post-transition",2,254,962,9.32,1898,"Polonium was discovered by Marie Curie and is highly radioactive."],
  ["At","Astatine",210,"halogen",2.2,302,350,7,1940,"Astatine is the rarest naturally occurring element on Earth."],
  ["Rn","Radon",222,"noble-gas",2.2,-71,-61.7,0.00973,1900,"Radon is a radioactive, colourless, odourless noble gas formed from radium decay."],
  ["Fr","Francium",223,"alkali-metal",0.7,27,677,1.87,1939,"Francium is the second-rarest naturally occurring element after astatine."],
  ["Ra","Radium",226,"alkaline-earth",0.9,696,1500,5.5,1898,"Radium was discovered by Marie and Pierre Curie in uranium ore."],
  ["Ac","Actinium",227,"actinide",1.1,1050,3200,10.07,1899,"Actinium glows in the dark due to its intense radioactivity."],
  ["Th","Thorium",232.04,"actinide",1.3,1750,4820,11.72,1829,"Thorium is a potential nuclear fuel that is more abundant than uranium."],
  ["Pa","Protactinium",231.04,"actinide",1.5,1572,4000,15.37,1913,"Protactinium is a dense, silvery-grey actinide metal."],
  ["U","Uranium",238.03,"actinide",1.38,1135,4131,18.95,1789,"Uranium is the fuel for nuclear reactors and atomic weapons."],
  ["Np","Neptunium",237,"actinide",1.36,644,4000,20.45,1940,"Neptunium was the first transuranic element to be synthesized."],
  ["Pu","Plutonium",244,"actinide",1.28,640,3228,19.84,1940,"Plutonium is used in nuclear weapons and as fuel for spacecraft."],
  ["Am","Americium",243,"actinide",1.3,1176,2011,13.69,1944,"Americium is used in smoke detectors and industrial gauges."],
  ["Cm","Curium",247,"actinide",1.3,1345,3110,13.51,1944,"Curium was named after Marie and Pierre Curie."],
  ["Bk","Berkelium",247,"actinide",1.3,986,2627,14.79,1949,"Berkelium was named after Berkeley, California."],
  ["Cf","Californium",251,"actinide",1.3,900,1470,15.1,1950,"Californium is a strong neutron emitter used in detecting gold and silver."],
  ["Es","Einsteinium",252,"actinide",1.3,860,996,8.84,1952,"Einsteinium was discovered in debris from the first hydrogen bomb test."],
  ["Fm","Fermium",257,"actinide",1.3,1527,null,null,1952,"Fermium was named after nuclear physicist Enrico Fermi."],
  ["Md","Mendelevium",258,"actinide",1.3,827,null,null,1955,"Mendelevium was named after Dmitri Mendeleev."],
  ["No","Nobelium",259,"actinide",1.3,827,null,null,1958,"Nobelium was named after Alfred Nobel."],
  ["Lr","Lawrencium",266,"actinide",1.3,1627,null,null,1961,"Lawrencium was named after Ernest Lawrence."],
  ["Rf","Rutherfordium",267,"transition-metal",null,null,null,null,1969,"Rutherfordium was named after Ernest Rutherford."],
  ["Db","Dubnium",268,"transition-metal",null,null,null,null,1970,"Dubnium was named after Dubna, Russia."],
  ["Sg","Seaborgium",269,"transition-metal",null,null,null,null,1974,"Seaborgium was named after Glenn T. Seaborg."],
  ["Bh","Bohrium",270,"transition-metal",null,null,null,null,1981,"Bohrium was named after Niels Bohr."],
  ["Hs","Hassium",269,"transition-metal",null,null,null,null,1984,"Hassium was named after Hesse, Germany."],
  ["Mt","Meitnerium",278,"unknown",null,null,null,null,1982,"Meitnerium was named after Lise Meitner."],
  ["Ds","Darmstadtium",281,"unknown",null,null,null,null,1994,"Darmstadtium was named after Darmstadt, Germany."],
  ["Rg","Roentgenium",282,"unknown",null,null,null,null,1994,"Roentgenium was named after Wilhelm Röntgen."],
  ["Cn","Copernicium",285,"transition-metal",null,null,null,null,1996,"Copernicium was named after Nicolaus Copernicus."],
  ["Nh","Nihonium",286,"unknown",null,null,null,null,2004,"Nihonium means 'Japan' in Japanese."],
  ["Fl","Flerovium",289,"unknown",null,null,null,null,1999,"Flerovium was named after Georgy Flyorov."],
  ["Mc","Moscovium",290,"unknown",null,null,null,null,2003,"Moscovium was named after Moscow."],
  ["Lv","Livermorium",293,"unknown",null,null,null,null,2000,"Livermorium was named after Lawrence Livermore National Laboratory."],
  ["Ts","Tennessine",294,"unknown",null,null,null,null,2010,"Tennessine was named after Tennessee."],
  ["Og","Oganesson",294,"unknown",null,null,null,null,2002,"Oganesson was named after Yuri Oganessian."]
];

// First ionisation energy in eV, index = Z - 1 (null: not measured).
const IE = [
  13.598, 24.587, 5.392, 9.323, 8.298, 11.26, 14.534, 13.618, 17.423, 21.565,
  5.139, 7.646, 5.986, 8.152, 10.487, 10.36, 12.968, 15.76, 4.341, 6.113,
  6.561, 6.828, 6.746, 6.767, 7.434, 7.902, 7.881, 7.64, 7.726, 9.394,
  5.999, 7.899, 9.789, 9.752, 11.814, 14.0, 4.177, 5.695, 6.217, 6.634,
  6.759, 7.092, 7.28, 7.36, 7.459, 8.337, 7.576, 8.994, 5.786, 7.344,
  8.608, 9.01, 10.451, 12.13, 3.894, 5.212, 5.577, 5.539, 5.473, 5.525,
  5.582, 5.644, 5.67, 6.15, 5.864, 5.939, 6.022, 6.108, 6.184, 6.254,
  5.426, 6.825, 7.55, 7.864, 7.834, 8.438, 8.967, 8.959, 9.226, 10.438,
  6.108, 7.417, 7.286, 8.414, 9.318, 10.749, 4.073, 5.278, 5.17, 6.307,
  5.89, 6.194, 6.266, 6.026, 5.974, 5.991, 6.198, 6.282, 6.42, 6.5,
  6.58, 6.65, 4.96,
];

// Empirical atomic radius in pm, index = Z - 1.
const RADIUS = [
  25, null, 145, 105, 85, 70, 65, 60, 50, null,
  180, 150, 125, 110, 100, 100, 100, null, 220, 180,
  160, 140, 135, 140, 140, 140, 135, 135, 135, 135,
  130, 125, 115, 115, 115, null, 235, 200, 180, 155,
  145, 145, 135, 130, 135, 140, 160, 155, 155, 145,
  145, 140, 140, null, 260, 215, 195, 185, 185, 185,
  185, 185, 185, 180, 175, 175, 175, 175, 175, 175,
  175, 155, 145, 135, 135, 130, 135, 135, 135, 150,
  190, 180, 160, 190, null, null, null, 215, 195, 180,
  180, 175, 175, 175, 175,
];

// Common oxidation states (the ones met in general chemistry).
const OX = {
  H: "−1, +1", He: "0", Li: "+1", Be: "+2", B: "+3", C: "−4, +2, +4", N: "−3, +3, +5", O: "−2",
  F: "−1", Ne: "0", Na: "+1", Mg: "+2", Al: "+3", Si: "−4, +4", P: "−3, +3, +5", S: "−2, +4, +6",
  Cl: "−1, +1, +3, +5, +7", Ar: "0", K: "+1", Ca: "+2", Sc: "+3", Ti: "+2, +3, +4",
  V: "+2, +3, +4, +5", Cr: "+2, +3, +6", Mn: "+2, +3, +4, +6, +7", Fe: "+2, +3", Co: "+2, +3",
  Ni: "+2", Cu: "+1, +2", Zn: "+2", Ga: "+3", Ge: "+2, +4", As: "−3, +3, +5", Se: "−2, +4, +6",
  Br: "−1, +1, +3, +5, +7", Kr: "0, +2", Rb: "+1", Sr: "+2", Y: "+3", Zr: "+4", Nb: "+3, +5",
  Mo: "+4, +6", Tc: "+4, +7", Ru: "+3, +4", Rh: "+3", Pd: "+2, +4", Ag: "+1", Cd: "+2",
  In: "+3", Sn: "+2, +4", Sb: "−3, +3, +5", Te: "−2, +4, +6", I: "−1, +1, +5, +7",
  Xe: "0, +2, +4, +6", Cs: "+1", Ba: "+2", La: "+3", Ce: "+3, +4", Pr: "+3", Nd: "+3",
  Pm: "+3", Sm: "+2, +3", Eu: "+2, +3", Gd: "+3", Tb: "+3", Dy: "+3", Ho: "+3", Er: "+3",
  Tm: "+3", Yb: "+2, +3", Lu: "+3", Hf: "+4", Ta: "+5", W: "+4, +6", Re: "+4, +7", Os: "+4, +8",
  Ir: "+3, +4", Pt: "+2, +4", Au: "+1, +3", Hg: "+1, +2", Tl: "+1, +3", Pb: "+2, +4",
  Bi: "+3", Po: "+2, +4", At: "−1, +1", Rn: "0", Fr: "+1", Ra: "+2", Ac: "+3", Th: "+4",
  Pa: "+5", U: "+3, +4, +5, +6", Np: "+3, +4, +5, +6", Pu: "+3, +4, +5, +6", Am: "+3",
  Cm: "+3", Bk: "+3, +4", Cf: "+3", Es: "+3", Fm: "+3", Md: "+3", No: "+2", Lr: "+3", Rf: "+4",
};

// Natural isotopes as mass number = abundance (atom %). Elements with no
// natural isotopes are absent and use LONGEST_LIVED instead.
const ISO_TEXT = `
H:1=99.9885,2=0.0115;He:3=0.000134,4=99.999866;Li:6=7.59,7=92.41;Be:9=100;B:10=19.9,11=80.1;
C:12=98.93,13=1.07;N:14=99.636,15=0.364;O:16=99.757,17=0.038,18=0.205;F:19=100;
Ne:20=90.48,21=0.27,22=9.25;Na:23=100;Mg:24=78.99,25=10.00,26=11.01;Al:27=100;
Si:28=92.223,29=4.685,30=3.092;P:31=100;S:32=94.99,33=0.75,34=4.25,36=0.01;Cl:35=75.76,37=24.24;
Ar:36=0.3336,38=0.0629,40=99.6035;K:39=93.2581,40=0.0117,41=6.7302;
Ca:40=96.941,42=0.647,43=0.135,44=2.086,46=0.004,48=0.187;Sc:45=100;
Ti:46=8.25,47=7.44,48=73.72,49=5.41,50=5.18;V:50=0.250,51=99.750;
Cr:50=4.345,52=83.789,53=9.501,54=2.365;Mn:55=100;Fe:54=5.845,56=91.754,57=2.119,58=0.282;Co:59=100;
Ni:58=68.0769,60=26.2231,61=1.1399,62=3.6345,64=0.9256;Cu:63=69.15,65=30.85;
Zn:64=49.17,66=27.73,67=4.04,68=18.45,70=0.61;Ga:69=60.108,71=39.892;
Ge:70=20.57,72=27.45,73=7.75,74=36.50,76=7.73;As:75=100;
Se:74=0.89,76=9.37,77=7.63,78=23.77,80=49.61,82=8.73;Br:79=50.69,81=49.31;
Kr:78=0.355,80=2.286,82=11.593,83=11.500,84=56.987,86=17.279;Rb:85=72.17,87=27.83;
Sr:84=0.56,86=9.86,87=7.00,88=82.58;Y:89=100;Zr:90=51.45,91=11.22,92=17.15,94=17.38,96=2.80;Nb:93=100;
Mo:92=14.53,94=9.15,95=15.84,96=16.67,97=9.60,98=24.39,100=9.82;
Ru:96=5.54,98=1.87,99=12.76,100=12.60,101=17.06,102=31.55,104=18.62;Rh:103=100;
Pd:102=1.02,104=11.14,105=22.33,106=27.33,108=26.46,110=11.72;Ag:107=51.839,109=48.161;
Cd:106=1.25,108=0.89,110=12.49,111=12.80,112=24.13,113=12.22,114=28.73,116=7.49;In:113=4.29,115=95.71;
Sn:112=0.97,114=0.66,115=0.34,116=14.54,117=7.68,118=24.22,119=8.59,120=32.58,122=4.63,124=5.79;
Sb:121=57.21,123=42.79;Te:120=0.09,122=2.55,123=0.89,124=4.74,125=7.07,126=18.84,128=31.74,130=34.08;
I:127=100;Xe:124=0.095,126=0.089,128=1.91,129=26.40,130=4.071,131=21.232,132=26.909,134=10.436,136=8.857;
Cs:133=100;Ba:130=0.106,132=0.101,134=2.417,135=6.592,136=7.854,137=11.232,138=71.698;
La:138=0.0888,139=99.9112;Ce:136=0.185,138=0.251,140=88.45,142=11.114;Pr:141=100;
Nd:142=27.2,143=12.2,144=23.8,145=8.3,146=17.2,148=5.7,150=5.6;
Sm:144=3.07,147=14.99,148=11.24,149=13.82,150=7.38,152=26.75,154=22.75;Eu:151=47.81,153=52.19;
Gd:152=0.20,154=2.18,155=14.80,156=20.47,157=15.65,158=24.84,160=21.86;Tb:159=100;
Dy:156=0.056,158=0.095,160=2.329,161=18.889,162=25.475,163=24.896,164=28.260;Ho:165=100;
Er:162=0.139,164=1.601,166=33.503,167=22.869,168=26.978,170=14.910;Tm:169=100;
Yb:168=0.123,170=2.982,171=14.09,172=21.68,173=16.103,174=32.026,176=12.996;Lu:175=97.401,176=2.599;
Hf:174=0.16,176=5.26,177=18.60,178=27.28,179=13.62,180=35.08;Ta:180=0.01201,181=99.98799;
W:180=0.12,182=26.50,183=14.31,184=30.64,186=28.43;Re:185=37.40,187=62.60;
Os:184=0.02,186=1.59,187=1.96,188=13.24,189=16.15,190=26.26,192=40.78;Ir:191=37.3,193=62.7;
Pt:190=0.012,192=0.782,194=32.86,195=33.78,196=25.21,198=7.36;Au:197=100;
Hg:196=0.15,198=9.97,199=16.87,200=23.10,201=13.18,202=29.86,204=6.87;Tl:203=29.52,205=70.48;
Pb:204=1.4,206=24.1,207=22.1,208=52.4;Bi:209=100;Th:232=100;Pa:231=100;U:234=0.0054,235=0.7204,238=99.2742
`;

// Isotopes that are radioactive although they occur in nature.
const RADIOACTIVE_NATURAL = new Set([
  "K40", "Rb87", "In115", "La138", "Sm147", "Lu176", "Re187", "Bi209", "Th232", "Pa231", "U234", "U235", "U238",
]);

// Mass in u of the most abundant natural isotope of each element (NIST, Atomic
// Weights and Isotopic Compositions, AME2012 masses). Used for exact masses.
const EXACT_TEXT = `
H=1.00782503,He=4.00260325,Li=7.01600344,Be=9.01218307,B=11.00930536,C=12,N=14.003074,O=15.99491462,
F=18.99840316,Ne=19.99244018,Na=22.98976928,Mg=23.9850417,Al=26.98153853,Si=27.97692653,P=30.973762,
S=31.97207117,Cl=34.96885268,Ar=39.96238312,K=38.96370649,Ca=39.96259086,Sc=44.95590828,Ti=47.94794198,
V=50.94395704,Cr=51.94050623,Mn=54.93804391,Fe=55.93493633,Co=58.93319429,Ni=57.93534241,Cu=62.92959772,
Zn=63.92914201,Ga=68.9255735,Ge=73.92117776,As=74.92159457,Se=79.9165218,Br=78.9183376,Kr=83.91149773,
Rb=84.91178974,Sr=87.9056125,Y=88.9058403,Zr=89.9046977,Nb=92.906373,Mo=97.90540482,Ru=101.9043441,
Rh=102.905498,Pd=105.9034804,Ag=106.9050916,Cd=113.90336509,In=114.90387878,Sn=119.90220163,Sb=120.903812,
Te=129.90622275,I=126.9044719,Xe=131.90415509,Cs=132.90545196,Ba=137.905247,La=138.9063563,Ce=139.9054431,
Pr=140.9076576,Nd=141.907729,Sm=151.9197397,Eu=152.921238,Gd=157.9241123,Tb=158.9253547,Dy=163.9291819,
Ho=164.9303288,Er=165.9302995,Tm=168.9342179,Yb=173.9388664,Lu=174.9407752,Hf=179.946557,Ta=180.9479958,
W=183.95093092,Re=186.9557501,Os=191.961477,Ir=192.9629216,Pt=194.9647917,Au=196.96656879,Hg=201.9706434,
Tl=204.9744278,Pb=207.9766525,Bi=208.9803991,Th=232.0380558,Pa=231.0358842,U=238.0507884
`;

// Longest-lived known isotope for elements with no stable or primordial isotope
// (half-life text only where it is well established).
const LONGEST_LIVED = {
  Tc: [97, "4.2 million years"], Pm: [145, "17.7 years"], Po: [209, "124 years"], At: [210, "8.1 hours"],
  Rn: [222, "3.8 days"], Fr: [223, "22 minutes"], Ra: [226, "1600 years"], Ac: [227, "21.8 years"],
  Np: [237, "2.1 million years"], Pu: [244, "80 million years"], Am: [243, "7370 years"],
  Cm: [247, "15.6 million years"], Bk: [247, "1380 years"], Cf: [251, "900 years"],
  Es: [252, "472 days"], Fm: [257, "100 days"], Md: [258, "52 days"], No: [259, "58 minutes"],
  Lr: [266, "11 hours"], Rf: [267, null], Db: [268, null], Sg: [269, null], Bh: [270, null],
  Hs: [269, null], Mt: [278, null], Ds: [281, null], Rg: [282, null], Cn: [285, null],
  Nh: [286, null], Fl: [289, null], Mc: [290, null], Lv: [293, null], Ts: [294, null], Og: [294, null],
};

// Ground-state configurations that depart from the Madelung (n + l) filling order.
const CONFIG_EXCEPTIONS = {
  Cr: { "3d": 5, "4s": 1 }, Cu: { "3d": 10, "4s": 1 }, Nb: { "4d": 4, "5s": 1 }, Mo: { "4d": 5, "5s": 1 },
  Ru: { "4d": 7, "5s": 1 }, Rh: { "4d": 8, "5s": 1 }, Pd: { "4d": 10, "5s": 0 }, Ag: { "4d": 10, "5s": 1 },
  La: { "4f": 0, "5d": 1, "6s": 2 }, Ce: { "4f": 1, "5d": 1, "6s": 2 }, Gd: { "4f": 7, "5d": 1, "6s": 2 },
  Pt: { "5d": 9, "6s": 1 }, Au: { "5d": 10, "6s": 1 }, Ac: { "5f": 0, "6d": 1, "7s": 2 },
  Th: { "5f": 0, "6d": 2, "7s": 2 }, Pa: { "5f": 2, "6d": 1, "7s": 2 }, U: { "5f": 3, "6d": 1, "7s": 2 },
  Np: { "5f": 4, "6d": 1, "7s": 2 }, Cm: { "5f": 7, "6d": 1, "7s": 2 }, Lr: { "5f": 14, "6d": 0, "7s": 2, "7p": 1 },
};

const SUBSHELL_ORDER = [
  "1s", "2s", "2p", "3s", "3p", "4s", "3d", "4p", "5s", "4d", "5p", "6s", "4f", "5d", "6p", "7s", "5f", "6d", "7p",
];
const L_OF = { s: 0, p: 1, d: 2, f: 3 };
const NOBLE_Z = [2, 10, 18, 36, 54, 86];
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const toSup = (n) => String(n).replace(/\d/g, (d) => SUP[d]);

/** Subshell occupancies for atomic number z, e.g. { "1s": 2, "2s": 1 }. */
export function subshells(z, symbol) {
  const occ = {};
  let left = z;
  for (const name of SUBSHELL_ORDER) {
    const cap = 2 * (2 * L_OF[name[1]] + 1);
    const n = Math.min(cap, left);
    if (n > 0) occ[name] = n;
    left -= n;
    if (left <= 0) break;
  }
  const ex = CONFIG_EXCEPTIONS[symbol];
  if (ex) {
    for (const [k, v] of Object.entries(ex)) {
      if (v > 0) occ[k] = v;
      else delete occ[k];
    }
  }
  return occ;
}

/** Ordered [name, count] pairs as written in a configuration (by n, then l). */
export function sortedSubshells(occ) {
  return Object.entries(occ).sort((a, b) => a[0][0] - b[0][0] || L_OF[a[0][1]] - L_OF[b[0][1]]);
}

/** Configuration text, optionally with a noble-gas core, e.g. "[Ar] 3d⁵ 4s¹". */
export function configText(el, { core = true } = {}) {
  const pairs = sortedSubshells(el.subshells);
  if (!core) return pairs.map(([k, v]) => k + toSup(v)).join(" ");
  const nz = [...NOBLE_Z].reverse().find((n) => n < el.z);
  if (!nz) return pairs.map(([k, v]) => k + toSup(v)).join(" ");
  const coreEl = ELEMENTS[nz - 1];
  const coreKeys = new Set(Object.keys(coreEl.subshells));
  const rest = pairs.filter(([k, v]) => !(coreKeys.has(k) && coreEl.subshells[k] === v));
  return `[${coreEl.symbol}] ` + rest.map(([k, v]) => k + toSup(v)).join(" ");
}

/** Subshells filled beyond the noble-gas core, as [name, count] pairs. */
export function valencePairs(el) {
  const pairs = sortedSubshells(el.subshells);
  const nz = [...NOBLE_Z].reverse().find((n) => n < el.z);
  if (!nz) return pairs;
  const coreEl = ELEMENTS[nz - 1];
  return pairs.filter(([k, v]) => coreEl.subshells[k] !== v);
}

/** Electrons per shell, e.g. [2, 8, 18, 32, 18, 1]. */
export function shellCounts(el) {
  const out = [];
  for (const [k, v] of Object.entries(el.subshells)) out[k[0] - 1] = (out[k[0] - 1] || 0) + v;
  return out.map((n) => n || 0);
}

function parseIsotopes() {
  const map = {};
  for (const part of ISO_TEXT.replace(/\s+/g, "").split(";")) {
    if (!part) continue;
    const [sym, list] = part.split(":");
    map[sym] = list.split(",").map((s) => {
      const [a, ab] = s.split("=");
      return { a: +a, abundance: +ab, radioactive: RADIOACTIVE_NATURAL.has(sym + a) };
    });
  }
  return map;
}

const ISO = parseIsotopes();
const EXACT = Object.fromEntries(EXACT_TEXT.replace(/\s+/g, "").split(",").map((p) => p.split("=")).map(([sym, m]) => [sym, +m]));

function blockOf(z, group) {
  if (group === 1 || group === 2 || z === 2) return "s";
  if (group >= 13) return "p";
  if (group >= 3 && group <= 12) return "d";
  return "f";
}

export const ELEMENTS = ROWS.map((r, i) => {
  const [symbol, name, mass, category, en, mp, bp, density, year, summary] = r;
  const z = i + 1;
  return {
    z, symbol, name, mass, category, en, mp, bp, density, year, summary,
    ie: IE[i] ?? null,
    radius: RADIUS[i] ?? null,
    ox: OX[symbol] || null,
    isotopes: ISO[symbol] || [],
    exact: EXACT[symbol] ?? null,
    longestLived: LONGEST_LIVED[symbol] || null,
    subshells: subshells(z, symbol),
  };
});

// Group, period, block from the layout.
LAYOUT.forEach((row, ri) =>
  row.forEach((z, ci) => {
    if (z > 0) {
      const el = ELEMENTS[z - 1];
      el.period = ri < 7 ? ri + 1 : ri === 8 ? 6 : 7;
      el.group = ri < 7 || z === 71 || z === 103 ? (z === 71 || z === 103 ? 3 : ci + 1) : null;
    }
  }),
);
for (const el of ELEMENTS) {
  el.block = blockOf(el.z, el.group);
  el.aliases = { Al: "aluminum", Cs: "cesium", S: "sulphur" }[el.symbol] || "";
  el.radioactive = el.z === 43 || el.z === 61 || el.z > 83;
  el.config = configText(el);
  el.shells = shellCounts(el);
  el.predicted = el.z >= 104;
}

const BY_SYMBOL = new Map(ELEMENTS.map((e) => [e.symbol, e]));
export const bySymbol = (s) => BY_SYMBOL.get(s) || null;

// Hydrogen isotopes written D and T in formulas.
export const PSEUDO = {
  D: { symbol: "D", name: "Deuterium", mass: 2.014102, exact: 2.01410178, z: 1 },
  T: { symbol: "T", name: "Tritium", mass: 3.016049, exact: 3.01604928, z: 1 },
};

/**
 * Physical state at a temperature in kelvin: "solid" | "liquid" | "gas", or
 * null when the melting or boiling point is not known.
 */
export function stateAt(el, kelvin) {
  if (el.mp == null) return null;
  // Helium has no melting point at 1 atm: it freezes only above about 25 atm.
  if (el.symbol === "He") return kelvin < el.bp + 273.15 ? "liquid" : "gas";
  const tm = el.mp + 273.15;
  if (el.bp == null) return kelvin < tm ? "solid" : null;
  const tb = el.bp + 273.15;
  if (tb < tm) return kelvin < tb ? "solid" : "gas"; // sublimes (arsenic)
  return kelvin < tm ? "solid" : kelvin < tb ? "liquid" : "gas";
}

/** Look an element up by symbol or name (case-insensitive). */
export function findElement(query) {
  const q = String(query).trim().toLowerCase();
  if (!q) return null;
  return (
    ELEMENTS.find((e) => e.symbol.toLowerCase() === q || e.name.toLowerCase() === q || e.aliases === q || String(e.z) === q) ||
    null
  );
}

export const sup = toSup;
