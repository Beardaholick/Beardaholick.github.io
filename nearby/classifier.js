/*! Nearby classifier — infers a device's kind from Bluetooth advertisement clues.
 *  Works in the browser (window.NearbyClassifier) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NearbyClassifier = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Type catalogue ---------- */
  // group = filter chip, portable = handheld/portable badge
  var TYPES = {
    iphone:       { label: 'iPhone',                 group: 'phones',  portable: true,  icon: 'phone' },
    ipad:         { label: 'iPad',                   group: 'phones',  portable: true,  icon: 'tablet' },
    'apple-watch':{ label: 'Apple Watch',            group: 'watches', portable: true,  icon: 'watch' },
    'mac-laptop': { label: 'Mac laptop (MacBook)',   group: 'computers', portable: true, icon: 'laptop' },
    'mac-desktop':{ label: 'Mac desktop',            group: 'computers', portable: false, icon: 'desktop' },
    apple:        { label: 'Apple device',           group: 'phones',  portable: true,  icon: 'apple' },
    earbuds:      { label: 'Earbuds / headphones',   group: 'audio',   portable: true,  icon: 'earbuds' },
    tracker:      { label: 'Tracker tag',            group: 'trackers',portable: false, icon: 'tag' },
    phone:        { label: 'Phone',                  group: 'phones',  portable: true,  icon: 'phone' },
    tablet:       { label: 'Tablet',                 group: 'phones',  portable: true,  icon: 'tablet' },
    laptop:       { label: 'Laptop',                 group: 'computers', portable: true, icon: 'laptop' },
    pc:           { label: 'Desktop / PC',           group: 'computers', portable: false, icon: 'desktop' },
    watch:        { label: 'Smartwatch / fitness band', group: 'watches', portable: true, icon: 'watch' },
    tv:           { label: 'TV / streaming device',  group: 'home',    portable: false, icon: 'tv' },
    speaker:      { label: 'Speaker',                group: 'audio',   portable: false, icon: 'speaker' },
    car:          { label: 'Car / vehicle',          group: 'cars',    portable: false, icon: 'car' },
    controller:   { label: 'Game controller / console', group: 'other', portable: true,  icon: 'gamepad' },
    accessory:    { label: 'Keyboard / mouse / accessory', group: 'other', portable: false, icon: 'keyboard' },
    iot:          { label: 'Smart-home / IoT',       group: 'home',    portable: false, icon: 'chip' },
    unknown:      { label: 'Unknown device',         group: 'other',   portable: false, icon: 'unknown' }
  };

  var GROUPS = [
    { key: 'all', label: 'All' },
    { key: 'phones', label: 'Phones & tablets' },
    { key: 'computers', label: 'Computers' },
    { key: 'watches', label: 'Watches' },
    { key: 'audio', label: 'Audio' },
    { key: 'cars', label: 'Cars' },
    { key: 'trackers', label: 'Trackers' },
    { key: 'home', label: 'TV & smart home' },
    { key: 'other', label: 'Other' }
  ];

  /* ---------- Bluetooth company identifiers (SIG assigned numbers) ---------- */
  var COMPANIES = {
    0x0002: 'Intel', 0x0006: 'Microsoft', 0x000F: 'Broadcom', 0x001D: 'Qualcomm',
    0x0057: 'Harman', 0x0059: 'Nordic Semiconductor', 0x005D: 'Realtek', 0x0067: 'Jabra (GN)',
    0x006B: 'Polar', 0x0075: 'Samsung', 0x0087: 'Garmin', 0x009E: 'Bose', 0x00C4: 'LG',
    0x00E0: 'Google', 0x012D: 'Sony', 0x0157: 'Huami (Amazfit/Xiaomi)', 0x0171: 'Amazon',
    0x027D: 'Huawei', 0x038F: 'Xiaomi', 0x0553: 'Nintendo', 0x05A7: 'Sonos', 0x004C: 'Apple'
  };
  // Brand-level type hints for company IDs (weak: only used when nothing better)
  var COMPANY_HINT = {
    0x0087: 'watch', 0x006B: 'watch', 0x0157: 'watch', 0x0067: 'earbuds', 0x009E: 'earbuds',
    0x0553: 'controller', 0x05A7: 'speaker', 0x0171: 'speaker', 0x0057: 'speaker'
  };

  /* ---------- GAP Appearance (category = value >> 6) ---------- */
  var APPEARANCE = {
    1: ['phone', 'Generic phone'], 2: ['pc', 'Generic computer'], 3: ['watch', 'Watch'],
    4: [null, 'Clock'], 5: ['tv', 'Display'], 6: ['accessory', 'Remote control'],
    8: ['tracker', 'Generic tag'], 9: ['tracker', 'Keyring'], 10: ['earbuds', 'Media player'],
    13: ['watch', 'Heart-rate sensor'], 15: ['accessory', 'HID device'], 17: ['watch', 'Running/walking sensor'],
    18: ['watch', 'Cycling sensor'], 49: ['watch', 'Pulse oximeter'], 52: ['watch', 'Outdoor sports'], 33: ['earbuds', 'Audio sink']
  };
  var APPEARANCE_EXACT = {
    0x0080: ['pc', 'Generic computer'], 0x0081: ['pc', 'Desktop'], 0x0082: ['pc', 'Mini PC'], 0x0083: ['laptop', 'Laptop'],
    0x0084: ['pc', 'Palm-size PC'], 0x0085: ['tablet', 'Tablet'], 0x0041: ['phone', 'Phone'],
    0x00C1: ['watch', 'Sports watch'], 0x00C2: ['watch', 'Smartwatch'],
    0x03C1: ['accessory', 'Keyboard'], 0x03C2: ['accessory', 'Mouse'], 0x03C3: ['controller', 'Joystick'], 0x03C4: ['controller', 'Gamepad'],
    0x0941: ['earbuds', 'Wearable audio'], 0x0942: ['earbuds', 'Earbud'], 0x0943: ['earbuds', 'Headset'], 0x0944: ['earbuds', 'Headphones']
  };

  /* ---------- 16-bit service UUID hints ---------- */
  var SERVICES = {
    '180d': ['watch', null, 'Heart-rate service'], '1812': ['accessory', null, 'HID (keyboard/mouse/controller) service'],
    '1816': ['watch', null, 'Cycling service'], '1814': ['watch', null, 'Running service'],
    '1826': ['watch', null, 'Fitness machine'], '181d': ['iot', null, 'Weight scale'], '1809': ['iot', null, 'Thermometer'],
    '1808': ['iot', null, 'Glucose'], '1810': ['iot', null, 'Blood pressure'], '181a': ['iot', null, 'Environmental sensor'],
    '1802': ['tracker', null, 'Immediate-alert service (finder tag)'],
    'fe2c': ['phone', 'Google', 'Google Fast Pair'], 'fe95': [null, 'Xiaomi', 'Xiaomi service'],
    'fee0': ['watch', 'Huami (Amazfit/Xiaomi)', 'Huami band service'], 'fee1': ['watch', 'Huami (Amazfit/Xiaomi)', 'Huami band service'],
    'fd5a': ['tracker', 'Samsung', 'Samsung SmartTag service'], 'feed': ['tracker', 'Tile', 'Tile service'],
    'fd44': ['tracker', 'Apple', 'Apple Find My network service'], 'feaa': ['iot', null, 'Eddystone beacon'],
    'febe': ['earbuds', 'Bose', 'Bose service'], '111e': ['car', null, 'Hands-free profile'], '111f': ['car', null, 'Hands-free (audio gateway)'],
    '110b': ['earbuds', null, 'Audio sink (A2DP)'], '1843': ['earbuds', null, 'LE Audio'], '184e': ['earbuds', null, 'LE Audio stream']
  };

  /* ---------- Apple pieces ---------- */
  var AIRPODS_MODELS = {
    0x0220: ['AirPods (1st gen)', 'Apple'], 0x0F20: ['AirPods (2nd gen)', 'Apple'], 0x1320: ['AirPods (3rd gen)', 'Apple'],
    0x0E20: ['AirPods Pro', 'Apple'], 0x1420: ['AirPods Pro (2nd gen)', 'Apple'], 0x0A20: ['AirPods Max', 'Apple'],
    0x0B20: ['Powerbeats Pro', 'Beats'], 0x0520: ['BeatsX', 'Beats'], 0x0620: ['Beats Solo3', 'Beats'], 0x0320: ['Powerbeats3', 'Beats'],
    0x0920: ['Beats Studio3', 'Beats'], 0x1020: ['Beats Flex', 'Beats'], 0x1120: ['Beats Studio Buds', 'Beats'], 0x1220: ['Beats Fit Pro', 'Beats']
  };

  /* ---------- Helpers ---------- */
  function toBytes(x) {
    if (!x) return [];
    if (typeof x === 'string') {          // hex string
      var out = [], s = x.replace(/[^0-9a-f]/gi, '');
      for (var i = 0; i + 1 < s.length; i += 2) out.push(parseInt(s.substr(i, 2), 16));
      return out;
    }
    if (typeof DataView !== 'undefined' && x instanceof DataView) {
      var a = []; for (var j = 0; j < x.byteLength; j++) a.push(x.getUint8(j)); return a;
    }
    if (x.length != null) return Array.prototype.slice.call(x);
    return [];
  }
  function shortUuid(u) {
    if (typeof u === 'number') return u.toString(16).padStart(4, '0');
    u = String(u).toLowerCase();
    var m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(u);
    if (m) return m[1];
    if (/^[0-9a-f]{4}$/.test(u)) return u;
    if (/^0x[0-9a-f]{4}$/.test(u)) return u.slice(2);
    return u;
  }
  function hex(bytes) { return bytes.map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

  /* ---------- Name rules (first match wins) ---------- */
  // [regex, type, brand, model|null, weight]
  var NAME_RULES = [
    [/airtag/i, 'tracker', 'Apple', 'AirTag', 0.97],
    [/smart\s?tag/i, 'tracker', 'Samsung', 'SmartTag', 0.95],
    [/\btile\b|chipolo|pebblebee|key\s?finder|\btracker\b/i, 'tracker', null, null, 0.85],
    [/airpods\s?max/i, 'earbuds', 'Apple', 'AirPods Max', 0.97],
    [/airpods\s?pro/i, 'earbuds', 'Apple', 'AirPods Pro', 0.97],
    [/airpods/i, 'earbuds', 'Apple', 'AirPods', 0.97],
    [/galaxy\s?buds/i, 'earbuds', 'Samsung', 'Galaxy Buds', 0.95],
    [/pixel\s?buds/i, 'earbuds', 'Google', 'Pixel Buds', 0.95],
    [/powerbeats|beats\s?(studio|solo|fit|flex|x|pro)|\bbeats\b/i, 'earbuds', 'Beats', null, 0.92],
    [/\bw[hf]-?\d{3,4}x?m?\d?|linkbuds/i, 'earbuds', 'Sony', null, 0.9],
    [/jbl\s?(tune|live|endurance|reflect|club|quantum|vibe|wave)/i, 'earbuds', 'JBL', null, 0.9],
    [/\bqc\s?(ultra|\d{2})|quietcomfort|bose.*(headphone|earbud|700|nc)/i, 'earbuds', 'Bose', null, 0.9],
    [/earbud|earphone|headphone|headset|\bbuds\b|freebuds|\bpods\b|jabra|soundcore\s?(life|liberty|space)|liberty\s?\d|sennheiser|momentum|\btws\b|airdopes|rockerz|nothing\s?ear|\bear\s?\(\d\)/i, 'earbuds', null, null, 0.85],

    [/apple\s?watch/i, 'apple-watch', 'Apple', 'Apple Watch', 0.97],
    [/galaxy\s?watch|gear\s?(s\d|fit|sport)|galaxy\s?fit/i, 'watch', 'Samsung', 'Galaxy Watch', 0.93],
    [/pixel\s?watch/i, 'watch', 'Google', 'Pixel Watch', 0.95],
    [/garmin|forerunner|fenix|vivoactive|vivosmart|instinct|\bvenu\b/i, 'watch', 'Garmin', null, 0.9],
    [/fitbit|\bversa\b|\binspire\s?\d?\b|\bluxe\b/i, 'watch', 'Fitbit', null, 0.88],
    [/mi\s?(smart\s?)?band|redmi\s?(watch|band)|amazfit|zepp|mi\s?watch|\bband\s?\d\b/i, 'watch', 'Xiaomi / Amazfit', null, 0.9],
    [/huawei\s?(band|watch)|watch\s?(gt|fit)\b|honor\s?(band|watch)/i, 'watch', 'Huawei', null, 0.9],
    [/whoop|\boura\b|polar\s?(h\d|ignite|vantage|grit|pacer)|suunto|coros|ticwatch|fossil|withings|wahoo|tickr|\bhrm\b|heart\s?rate/i, 'watch', null, null, 0.8],
    [/\bwatch\b|smartwatch|smart\s?band|\bband\b/i, 'watch', null, null, 0.6],

    [/iphone/i, 'iphone', 'Apple', 'iPhone', 0.97],
    [/ipad/i, 'ipad', 'Apple', 'iPad', 0.97],
    [/macbook|mac\s?book/i, 'mac-laptop', 'Apple', 'MacBook', 0.97],
    [/\bimac\b|mac\s?mini|mac\s?studio|mac\s?pro\b/i, 'mac-desktop', 'Apple', 'Mac desktop', 0.95],
    [/\bmac\b/i, 'mac-laptop', 'Apple', 'Mac', 0.7],
    [/apple\s?tv/i, 'tv', 'Apple', 'Apple TV', 0.95],
    [/homepod/i, 'speaker', 'Apple', 'HomePod', 0.95],
    [/apple\s?pencil|magic\s?(keyboard|mouse|trackpad)/i, 'accessory', 'Apple', null, 0.92],
    [/vision\s?pro/i, 'accessory', 'Apple', 'Vision Pro', 0.85],

    [/galaxy\s?tab|\bsm-[tx]\d{3}/i, 'tablet', 'Samsung', 'Galaxy Tab', 0.93],
    [/galaxy\s?book/i, 'laptop', 'Samsung', 'Galaxy Book', 0.93],
    [/galaxy\s?(s|a|z|note|m|f|xcover)\s?\d+|\bsm-[a-gjn]\d{3}|samsung\s?(galaxy|phone)/i, 'phone', 'Samsung', 'Galaxy', 0.93],
    [/pixel\s?tablet/i, 'tablet', 'Google', 'Pixel Tablet', 0.93],
    [/pixel\s?(\d|fold|pro)/i, 'phone', 'Google', 'Pixel', 0.93],
    [/oneplus|xiaomi\s?\d|redmi\s?(note|\d)|\bpoco\s?[a-z]\d|\bmi\s?\d{1,2}\b/i, 'phone', null, null, 0.85],
    [/huawei\s?(p|mate|nova)\w*|honor\s?\d|oppo|realme|vivo\s?[vxy]\d|moto\s?(g|e|edge)|motorola|nothing\s?phone|tecno|infinix|itel|xperia|\bandroid\b/i, 'phone', null, null, 0.8],

    [/^laptop-/i, 'laptop', 'Windows', null, 0.9],
    [/^desktop-/i, 'pc', 'Windows', null, 0.9],
    [/surface\s?(pro|laptop|go|book)|thinkpad|latitude|inspiron|\bxps\b|elitebook|probook|zbook|spectre|pavilion|zenbook|vivobook|ideapad|\byoga\b|\blegion\b|\bloq\b|predator|\bswift\b|aspire|\bnitro\b|razer\s?blade|chromebook|notebook|\blaptop\b|matebook|\bgram\b|\bvaio\b|\bomen\b|\bg15\b|\brog\b|\btuf\b/i, 'laptop', null, null, 0.85],
    [/\bdesktop\b|workstation|\bpc\b|\boptiplex\b|\bimac\b|win(dows)?[-\s]?(pc|10|11)|\bnuc\b/i, 'pc', null, null, 0.75],

    [/jbl|boombox|megaboom|wonderboom|marshall|soundlink|partybox|harman|\bsrs-|\bsonos\b|\becho\s?(dot|show|pop|studio)?\b|alexa|nest\s?(mini|audio|hub)|google\s?home|speaker|soundbar|bang\s?&?\s?olufsen|beosound|\bue\s?(boom|roll)|anker\s?soundcore|boat\s?stone|yamaha|denon/i, 'speaker', null, null, 0.82],
    [/\btv\b|bravia|vizio|\broku\b|chromecast|fire\s?(tv|stick)|android\s?tv|google\s?tv|webos|tizen|hisense|\btcl\b|mi\s?tv|tv\s?stick|projector|\[tv\]|\[av\]/i, 'tv', null, null, 0.85],

    [/dualsense|dualshock|joy-?con|pro\s?controller|xbox\s?(wireless|controller|elite)|8bitdo|steam\s?controller|stadia|gamepad|controller/i, 'controller', null, null, 0.9],
    [/playstation|\bps[345]\b|\bxbox\b|nintendo\s?switch|steam\s?deck/i, 'controller', null, null, 0.8],

    [/keyboard|\bmouse\b|trackpad|logitech|\bmx\s?(master|keys|anywhere)|keychron|stylus|presenter|clicker|\bkb\b|deathadder|basilisk/i, 'accessory', null, null, 0.8],

    [/govee|ihoment|elk-bledom|led\s?strip|bulb|\blamp\b|\blight\b|\bplug\b|socket|thermostat|sensor|beacon|doorbell|\block\b|printer|camera|gopro|\bdji\b|drone|esp32|esp_|raspberry|arduino|hm-?10|nrf52|\bscale\b|thermometer|oximeter|glucose|toothbrush|oral-b|roomba|roborock|dyson|\bhue\b|philips|tuya|shelly|switchbot|eufy|\bnest\b/i, 'iot', null, null, 0.7]
  ];

  var CAR_BRANDS_ANYWHERE = /tesla|\bbmw\b|mercedes|\bbenz\b|\baudi\b|porsche|toyota|lexus|nissan|infiniti|\bhonda\b|\bacura\b|chevrolet|chevy|\bgmc\b|cadillac|\bjeep\b|\bdodge\b|chrysler|volvo|polestar|\bkia\b|hyundai|genesis\s?g|mazda|subaru|mitsubishi|suzuki|land\s?rover|range\s?rover|jaguar|bentley|rolls[- ]?royce|ferrari|lamborghini|maserati|\bbyd\b|\bnio\b|xpeng|geely|\bchery\b|haval|jetour|omoda|\blucid\b|rivian|peugeot|citro[eë]n|renault|\bfiat\b|\bskoda\b|cupra|isuzu|mclaren|aston\s?martin|volkswagen|\bvw\b|\bford\b|lincoln|buick/i;
  var CAR_GENERIC = /\bcar\b|my\s?car|carplay|android\s?auto|hands[\s-]?free|\bhfp\b|vehicle|uconnect|\bmbux\b|\bidrive\b|\bmmi\b|\bsync\s?\d?\b|bt[-\s]?audio|car\s?kit|\bobd/i;

  function parseOwner(name) {
    var m = /^(.{1,40}?)[’'‘]s\s+(.+)$/.exec(name || '');
    if (m) return { owner: m[1].trim(), rest: m[2].trim() };
    return { owner: null, rest: (name || '').trim() };
  }

  /* ---------- Vote collection ---------- */
  function vote(list, type, weight, reason, extra) {
    var v = { type: type, weight: weight, reason: reason };
    if (extra) for (var k in extra) v[k] = extra[k];
    list.push(v);
  }

  function nameVotes(name, votes) {
    if (!name) return null;
    var p = parseOwner(name), n = p.rest || name;
    var hit = null;
    // Car brands first (e.g. "BMW 12345", "Tesla Model Y"), but never override a clear computer/phone name
    var i, r;
    var isCar = false;
    if (CAR_BRANDS_ANYWHERE.test(n) || CAR_GENERIC.test(n)) isCar = true;
    // names that are obviously something else even if they contain a car word
    if (isCar && /iphone|ipad|macbook|airpods|watch|galaxy|pixel|laptop|desktop|buds|headphone|speaker|\btv\b|tesla\s?(coil)?\s?(speaker)/i.test(n)) isCar = false;
    if (isCar) {
      var brandM = CAR_BRANDS_ANYWHERE.exec(n);
      var brand = brandM ? brandM[0].replace(/^\w/, function (c) { return c.toUpperCase(); }) : null;
      if (brand && /^bmw$/i.test(brand)) brand = 'BMW';
      if (brand && /^byd$|^nio$|^gmc$|^vw$/i.test(brand)) brand = brand.toUpperCase();
      vote(votes, 'car', brandM ? 0.92 : 0.85, 'Name looks like a car: “' + name + '”', { brand: brand });
      hit = { owner: p.owner };
      return hit;
    }
    for (i = 0; i < NAME_RULES.length; i++) {
      r = NAME_RULES[i];
      if (r[0].test(n)) {
        vote(votes, r[1], r[4], 'Name “' + name + '” matches ' + (r[3] || TYPES[r[1]].label), { brand: r[2], model: r[3] });
        return { owner: p.owner };
      }
    }
    return { owner: p.owner };
  }

  function appleVotes(bytes, votes) {
    var i = 0, seen = 0;
    while (i + 1 < bytes.length) {
      var t = bytes[i], len = bytes[i + 1];
      if (len < 0 || i + 2 + len > bytes.length + 1) { /* tolerate truncation */ }
      var payload = bytes.slice(i + 2, i + 2 + len);
      seen++;
      if (t === 0x07 && payload.length >= 3) {
        var model = (payload[1] << 8) | payload[2];
        var m = AIRPODS_MODELS[model];
        vote(votes, 'earbuds', 0.95, 'Apple proximity-pairing frame (AirPods/Beats)' + (m ? ': ' + m[0] : ''), { brand: m ? m[1] : 'Apple', model: m ? m[0] : 'AirPods / Beats' });
      } else if (t === 0x12) {
        vote(votes, 'tracker', 0.55, 'Apple Find My (offline-finding) frame — AirTag or other Find My item', { brand: 'Apple', model: 'Find My item' });
      } else if (t === 0x10) {
        vote(votes, 'apple', 0.5, 'Apple Continuity “Nearby Info” frame — an iPhone, iPad or Mac', { brand: 'Apple' });
      } else if (t === 0x0f) {
        vote(votes, 'apple', 0.5, 'Apple Continuity “Nearby Action” frame — iPhone/iPad/Mac', { brand: 'Apple' });
      } else if (t === 0x0c) {
        vote(votes, 'apple', 0.5, 'Apple Handoff frame — iPhone/iPad/Mac', { brand: 'Apple' });
      } else if (t === 0x05) {
        vote(votes, 'apple', 0.5, 'Apple AirDrop frame — iPhone/iPad/Mac', { brand: 'Apple' });
      } else if (t === 0x0b) {
        vote(votes, 'apple-watch', 0.45, 'Apple “Magic Switch” frame (typical of an Apple Watch)', { brand: 'Apple', model: 'Apple Watch' });
      } else if (t === 0x09) {
        vote(votes, 'tv', 0.5, 'Apple AirPlay-target frame — Apple TV or AirPlay speaker', { brand: 'Apple' });
      } else if (t === 0x06) {
        vote(votes, 'iot', 0.6, 'Apple HomeKit accessory frame', { brand: 'Apple', model: 'HomeKit accessory' });
      } else if (t === 0x02) {
        vote(votes, 'iot', 0.55, 'iBeacon frame', { brand: 'Apple', model: 'iBeacon' });
      } else if (t === 0x03) {
        vote(votes, 'iot', 0.5, 'Apple AirPrint frame — printer', { brand: 'Apple', model: 'Printer' });
      }
      i += 2 + len;
      if (len === 0 && i > 40) break;
    }
    return seen;
  }

  var MS_CDP_TYPES = {
    1: ['controller', 'Xbox One'], 6: ['iphone', 'iPhone'], 7: ['ipad', 'iPad'], 8: ['phone', 'Android phone'],
    9: ['pc', 'Windows desktop'], 11: ['phone', 'Windows phone'], 12: ['laptop', 'Linux device'], 13: ['iot', 'Windows IoT'],
    14: ['tv', 'Surface Hub'], 15: ['laptop', 'Windows laptop'], 16: ['tablet', 'Windows tablet']
  };
  function microsoftVotes(bytes, votes) {
    if (bytes.length >= 2 && bytes[0] === 0x01) {
      var dt = bytes[1] & 0x3f, m = MS_CDP_TYPES[dt];
      if (m) vote(votes, m[0], 0.7, 'Microsoft Connected Devices (CDP) beacon says: ' + m[1], { brand: dt === 6 || dt === 7 ? 'Apple' : 'Microsoft Windows', model: m[1] });
    }
  }

  /* ---------- Main entry ---------- */
  function classify(input) {
    input = input || {};
    var name = (input.name || '').trim();
    var votes = [], reasons = [], companyBrand = null, companyId = null;
    var mfr = input.manufacturerData || {};
    var info = nameVotes(name, votes) || { owner: null };

    // Manufacturer data
    Object.keys(mfr).forEach(function (k) {
      var id = Number(k), bytes = toBytes(mfr[k]);
      if (isNaN(id)) return;
      if (COMPANIES[id] && !companyBrand) { companyBrand = COMPANIES[id]; companyId = id; }
      if (id === 0x004C) appleVotes(bytes, votes);
      else if (id === 0x0006) microsoftVotes(bytes, votes);
      else if (COMPANY_HINT[id]) vote(votes, COMPANY_HINT[id], 0.35, 'Made by ' + COMPANIES[id] + ' (company ID 0x' + id.toString(16).toUpperCase().padStart(4, '0') + ')', { brand: COMPANIES[id] });
    });
    // Company ID alone for Apple without parsable frames
    if (companyId === 0x004C && !votes.some(function (v) { return v.brand === 'Apple'; })) {
      vote(votes, 'apple', 0.3, 'Apple company ID in advertisement', { brand: 'Apple' });
    }

    // Appearance
    if (input.appearance != null && input.appearance !== 0) {
      var ap = input.appearance, ex = APPEARANCE_EXACT[ap];
      if (ex) vote(votes, ex[0], 0.6, 'GAP appearance: ' + ex[1], {});
      else {
        var cat = ap >> 6, c = APPEARANCE[cat];
        if (c && c[0]) vote(votes, c[0], 0.45, 'GAP appearance category: ' + c[1], {});
      }
    }

    // Service UUIDs
    (input.uuids || []).forEach(function (u) {
      var s = SERVICES[shortUuid(u)];
      if (s) {
        if (s[0]) vote(votes, s[0], 0.4, 'Advertises ' + s[2], { brand: s[1] });
        else if (s[1]) vote(votes, 'unknown', 0.05, 'Advertises ' + s[2], { brand: s[1] });
      }
    });

    // Name hints for unnamed classes (e.g. "Unnamed" generic)
    // ---- Resolve ----
    var byType = {}, apple = 0;
    votes.forEach(function (v) {
      if (v.type === 'apple') { apple = 1 - (1 - apple) * (1 - v.weight); return; }
      if (v.type === 'unknown') return;
      byType[v.type] = 1 - (1 - (byType[v.type] || 0)) * (1 - v.weight);
    });
    var types = Object.keys(byType).sort(function (a, b) { return byType[b] - byType[a]; });
    var type = 'unknown', score = 0, runnerUp = 0;
    if (types.length) { type = types[0]; score = byType[type]; runnerUp = types[1] ? byType[types[1]] : 0; }

    var winnerVotes = votes.filter(function (v) { return v.type === type; });
    var brand = null, model = null;
    winnerVotes.forEach(function (v) { if (!brand && v.brand) brand = v.brand; if (!model && v.model) model = v.model; });

    // Generic Apple evidence: supports Apple winners, or becomes the answer on its own
    var APPLE_TYPES = { iphone: 1, ipad: 1, 'apple-watch': 1, 'mac-laptop': 1, 'mac-desktop': 1 };
    if (APPLE_TYPES[type] || brand === 'Apple') {
      if (apple) score = 1 - (1 - score) * (1 - apple * 0.6);
    } else if (!types.length || score < apple) {
      if (apple) { type = 'apple'; score = apple; brand = 'Apple'; model = null; runnerUp = 0;
        winnerVotes = votes.filter(function (v) { return v.type === 'apple'; }); }
    }

    // iOS "Nearby Info" with a name containing Apple device word handled by name rules already.
    // Contradiction penalty
    if (runnerUp && score - runnerUp < 0.15) score *= 0.85;

    if (!brand) brand = companyBrand;
    if (!brand && type === 'unknown') brand = null;

    var reasonSet = {};
    votes.forEach(function (v) { if ((v.type === type || (type === 'apple' && v.type === 'apple') || v.type === 'apple') && !reasonSet[v.reason]) { reasonSet[v.reason] = 1; reasons.push(v.reason); } });
    if (!reasons.length && companyBrand) reasons.push('Made by ' + companyBrand);
    if (!reasons.length) reasons.push(name ? 'No clear match for the name “' + name + '”' : 'No name or recognisable data in the advertisement');

    var confidence = score >= 0.8 ? 'high' : score >= 0.5 ? 'medium' : 'low';
    if (type === 'unknown') { confidence = 'low'; score = 0; }

    var meta = TYPES[type];
    var label = meta.label;
    if (type === 'tracker' && model === 'AirTag') label = 'AirTag';
    return {
      type: type, label: label, group: meta.group, icon: meta.icon, portable: !!meta.portable,
      brand: brand || null, model: model || null, owner: info.owner || null,
      confidence: confidence, score: Math.round(score * 100) / 100,
      reasons: reasons, companyId: companyId
    };
  }

  /* ---------- Signal → proximity ---------- */
  function proximity(rssi) {
    if (rssi == null || isNaN(rssi)) return { key: 'unknown', label: 'No signal reading', bars: 0, approx: '' };
    if (rssi >= -55) return { key: 'very-close', label: 'Very close', bars: 4, approx: 'under ~1 m' };
    if (rssi >= -70) return { key: 'nearby', label: 'Nearby', bars: 3, approx: '~1–5 m' };
    if (rssi >= -85) return { key: 'far', label: 'Far', bars: 2, approx: '~5–15 m' };
    return { key: 'far', label: 'Far', bars: 1, approx: '15 m+ or blocked' };
  }

  return {
    classify: classify, proximity: proximity, TYPES: TYPES, GROUPS: GROUPS, COMPANIES: COMPANIES,
    parseOwner: parseOwner, toBytes: toBytes, shortUuid: shortUuid, hex: hex
  };
});
