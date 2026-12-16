var display = require("display");
var keyboard = require("keyboard");
var dialog = require("dialog");
var storage = require("storage");

// Color Palette (RGB565)
var BG = display.color(15, 18, 28);
var HEADER = display.color(90, 160, 255);
var ACCENT = display.color(0, 220, 150);
var TEXT = display.color(245, 245, 245);
var MUTED = display.color(140, 150, 165);
var WARN = display.color(255, 190, 60);

var LOG_FILE = "/calc_history.txt";

var menuItems = [
  "1. Ohm's Law (V, I, R)",
  "2. Power / Watts (V, I)",
  "3. Resistor Network (S/P)",
  "4. Voltage Divider",
  "5. LED Resistor Sizer",
  "6. Resistor Color Decoder",
  "7. View Saved History",
  "8. Exit App"
];
var selectedIdx = 0;

// E24 Standard Resistor Base Values
var E24_BASE = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1
];

// Helper: Format numbers with metric prefixes (u, m, k, M, G)
function formatUnit(val, unit) {
  if (isNaN(val) || !isFinite(val)) return "Error";
  var absVal = Math.abs(val);
  if (absVal === 0) return "0 " + unit;
  if (absVal >= 1000000000) return (val / 1000000000).toFixed(2) + " G" + unit;
  if (absVal >= 1000000) return (val / 1000000).toFixed(3) + " M" + unit;
  if (absVal >= 1000) return (val / 1000).toFixed(3) + " k" + unit;
  if (absVal < 0.001) return (val * 1000000).toFixed(2) + " u" + unit;
  if (absVal < 1) return (val * 1000).toFixed(2) + " m" + unit;
  return val.toFixed(3) + " " + unit;
}

// Helper: Append calculation entry to SD card (falls back to LittleFS automatically)
function appendLog(category, summary) {
  var existing = "";
  try {
    existing = storage.read({ fs: null, path: LOG_FILE });
  } catch (e) {
    existing = "";
  }
  var entry = "[" + category + "] " + summary + "\n";
  try {
    storage.write({ fs: null, path: LOG_FILE }, existing + entry);
    dialog.success("Saved to " + LOG_FILE, true);
  } catch (err) {
    dialog.error("Save failed: " + err.message, true);
  }
}

// Helper: Wait on result screen; Turn dial to Save, Click/Back to return
function waitForResultAction(category, logSummary) {
  display.setTextSize(1);
  display.setTextColor(MUTED);
  if (logSummary) {
    display.drawString("[Turn] Save to SD | [Click/Back] Menu", 10, 154);
  } else {
    display.drawString("[Click/Back] Return to Menu", 10, 154);
  }

  var saved = false;
  while (true) {
    if (logSummary && !saved && (keyboard.getNextPress(50) || keyboard.getPrevPress(50))) {
      appendLog(category, logSummary);
      saved = true;
      display.drawFillRect(0, 150, 320, 20, BG);
      display.setTextColor(ACCENT);
      display.drawString("Logged! [Click/Back] Return to Menu", 10, 154);
    }
    if (keyboard.getSelPress(50) || keyboard.getEscPress(50)) break;
    delay(20);
  }
}

// Helper: Find nearest standard E24 resistor >= target
function getNearestE24(ohms) {
  if (ohms <= 0 || !isFinite(ohms)) return 0;
  var decade = Math.pow(10, Math.floor(Math.log(ohms) / Math.LN10));
  var normalized = ohms / decade;
  for (var i = 0; i < E24_BASE.length; i++) {
    if (E24_BASE[i] >= normalized - 0.001) {
      return E24_BASE[i] * decade;
    }
  }
  return 10 * decade;
}

// Helper: Parse input supporting metric suffixes (p, n, u, m, k/K, M, G)
function getNumberInput(title) {
  var raw = dialog.prompt("", 32, title);
  if (raw === null) return null;
  var str = raw.replace(/^\s+|\s+$/g, "");
  if (str === "") return null;

  var lastChar = str.charAt(str.length - 1);
  var multiplier = 1;
  var numPart = str;

  if (lastChar === "p") { multiplier = 1e-12; numPart = str.slice(0, -1); }
  else if (lastChar === "n") { multiplier = 1e-9; numPart = str.slice(0, -1); }
  else if (lastChar === "u") { multiplier = 1e-6; numPart = str.slice(0, -1); }
  else if (lastChar === "m") { multiplier = 1e-3; numPart = str.slice(0, -1); }
  else if (lastChar === "k" || lastChar === "K") { multiplier = 1e3; numPart = str.slice(0, -1); }
  else if (lastChar === "M") { multiplier = 1e6; numPart = str.slice(0, -1); }
  else if (lastChar === "G") { multiplier = 1e9; numPart = str.slice(0, -1); }

  var num = parseFloat(numPart);
  if (isNaN(num)) {
    dialog.error("Invalid input (e.g. 4.7k, 20m)", true);
    return null;
  }
  return num * multiplier;
}

// Draw Scrollable Main Menu (6 visible rows on 320x170 screen)
function drawMainMenu() {
  display.fill(BG);
  display.setTextSize(2);
  display.setTextColor(HEADER);
  display.drawString("Electronics Calc", 10, 8);

  var maxVisible = 6;
  var startIdx = 0;
  if (selectedIdx >= maxVisible) {
    startIdx = selectedIdx - maxVisible + 1;
  }

  display.setTextSize(1);
  for (var i = 0; i < maxVisible; i++) {
    var itemIdx = startIdx + i;
    if (itemIdx >= menuItems.length) break;
    var y = 34 + (i * 19);
    if (itemIdx === selectedIdx) {
      display.setTextColor(ACCENT);
      display.drawString("> " + menuItems[itemIdx], 12, y);
    } else {
      display.setTextColor(TEXT);
      display.drawString("  " + menuItems[itemIdx], 12, y);
    }
  }

  display.setTextColor(MUTED);
  display.drawString("Rotate: Scroll (" + (selectedIdx + 1) + "/" + menuItems.length + ") | Click: Open", 10, 154);
}

// ==========================================
// 1. OHM'S LAW CALCULATOR (V = I * R)
// ==========================================
function runOhmsLaw() {
  var options = [
    "Solve for Voltage (V)",
    "Solve for Current (I)",
    "Solve for Resistance (R)",
    "Cancel"
  ];
  var subIdx = 0;

  function drawSub() {
    display.fill(BG);
    display.setTextSize(2);
    display.setTextColor(HEADER);
    display.drawString("Ohm's Law", 10, 10);
    display.setTextSize(1);
    for (var i = 0; i < options.length; i++) {
      display.setTextColor(i === subIdx ? ACCENT : TEXT);
      display.drawString((i === subIdx ? "> " : "  ") + options[i], 12, 45 + i * 23);
    }
  }

  drawSub();
  while (true) {
    if (keyboard.getNextPress(50)) { subIdx = (subIdx + 1) % options.length; drawSub(); }
    if (keyboard.getPrevPress(50)) { subIdx = (subIdx - 1 + options.length) % options.length; drawSub(); }
    var selectPressed = keyboard.getSelPress(50);
    if (keyboard.getEscPress(50) || (selectPressed && subIdx === 3)) return;
    if (selectPressed) break;
    delay(20);
  }

  var v = 0, i = 0, r = 0, solvedLabel = "", resultStr = "";

  if (subIdx === 0) {
    i = getNumberInput("Current I (e.g. 20m, 1.5):");
    if (i === null) return;
    r = getNumberInput("Resistance R (e.g. 4.7k, 330):");
    if (r === null) return;
    v = i * r;
    solvedLabel = "Voltage (V = I * R)";
    resultStr = formatUnit(v, "V");
  } else if (subIdx === 1) {
    v = getNumberInput("Voltage V (e.g. 3.3, 5, 12):");
    if (v === null) return;
    r = getNumberInput("Resistance R (e.g. 10k, 470):");
    if (r === null || r === 0) {
      if (r === 0) dialog.error("Resistance cannot be 0", true);
      return;
    }
    i = v / r;
    solvedLabel = "Current (I = V / R)";
    resultStr = formatUnit(i, "A");
  } else if (subIdx === 2) {
    v = getNumberInput("Voltage V (e.g. 5, 12):");
    if (v === null) return;
    i = getNumberInput("Current I (e.g. 15m, 0.5):");
    if (i === null || i === 0) {
      if (i === 0) dialog.error("Current cannot be 0", true);
      return;
    }
    r = v / i;
    solvedLabel = "Resistance (R = V / I)";
    resultStr = formatUnit(r, "Ohm");
  }

  var p = v * i;
  display.fill(BG);
  display.setTextSize(1);
  display.setTextColor(HEADER);
  display.drawString(solvedLabel, 10, 10);

  display.setTextSize(2);
  display.setTextColor(ACCENT);
  display.drawString(resultStr, 10, 34);

  display.setTextSize(1);
  display.setTextColor(TEXT);
  display.drawString("V: " + formatUnit(v, "V"), 10, 70);
  display.drawString("I: " + formatUnit(i, "A"), 10, 88);
  display.drawString("R: " + formatUnit(r, "Ohm"), 10, 106);
  display.drawString("P: " + formatUnit(p, "W"), 10, 124);

  var logStr = "V=" + formatUnit(v, "V") + ", I=" + formatUnit(i, "A") + ", R=" + formatUnit(r, "Ohm") + ", P=" + formatUnit(p, "W");
  waitForResultAction("Ohm's Law", logStr);
}

// ==========================================
// 2. POWER / WATTS CALCULATOR (P = V * I)
// ==========================================
function runPowerCalc() {
  var v = getNumberInput("Voltage V (e.g. 5, 12, 24):");
  if (v === null) return;
  var i = getNumberInput("Current I (e.g. 250m, 2.5):");
  if (i === null) return;

  var watts = v * i;
  var equivR = (i !== 0) ? (v / i) : 0;

  display.fill(BG);
  display.setTextSize(1);
  display.setTextColor(HEADER);
  display.drawString("Electrical Power (P = V * I)", 10, 10);

  display.setTextSize(2);
  display.setTextColor(ACCENT);
  display.drawString(formatUnit(watts, "W"), 10, 36);

  display.setTextSize(1);
  display.setTextColor(TEXT);
  display.drawString("Voltage: " + formatUnit(v, "V"), 10, 76);
  display.drawString("Current: " + formatUnit(i, "A"), 10, 94);
  if (i !== 0) {
    display.drawString("Implied Load: " + formatUnit(equivR, "Ohm"), 10, 112);
  }

  var logStr = "P=" + formatUnit(watts, "W") + " (" + formatUnit(v, "V") + " @ " + formatUnit(i, "A") + ")";
  waitForResultAction("Power", logStr);
}

// ==========================================
// 3. SERIES & PARALLEL RESISTOR NETWORK
// ==========================================
function runResistorCalc() {
  var resistors = [];
  var rTotal = 0;
  var circuitStr = "";

  function renderBuilder() {
    display.fill(BG);
    display.setTextSize(1);
    display.setTextColor(HEADER);
    display.drawString("Resistor Network (" + resistors.length + " added)", 10, 8);

    rTotal = 0;
    circuitStr = "";

    for (var i = 0; i < resistors.length; i++) {
      var item = resistors[i];
      if (i === 0) {
        rTotal = item.val;
        circuitStr = formatUnit(item.val, "");
      } else if (item.pos === "S") {
        rTotal = rTotal + item.val;
        circuitStr += " + " + formatUnit(item.val, "");
      } else {rTotal = (rTotal + item.val === 0) ? 0 : (rTotal * item.val) / (rTotal + item.val);
circuitStr += " || " + formatUnit(item.val, "");
}
}
display.setTextSize(2);
display.setTextColor(ACCENT);
display.drawString("Req: " + formatUnit(rTotal, "Ohm"), 10, 26);
display.setTextSize(1);
display.setTextColor(TEXT);
var dispChain = circuitStr;
if (dispChain.length > 48) {
dispChain = "..." + dispChain.substring(dispChain.length - 45);
}
display.drawString(resistors.length === 0 ? "Chain: (Empty)" : "Chain: " + dispChain, 10, 56);
display.setTextColor(HEADER);
display.drawString("Controls:", 10, 80);
display.setTextColor(TEXT);
display.drawString("[Click] Add Resistor (Series/Parallel)", 10, 96);
display.drawString("[Turn]  Remove Last Resistor", 10, 112);
display.drawString("[Back]  Save Prompt & Exit", 10, 128);
}
var firstVal = getNumberInput("R1 Value (e.g. 1k, 470):");
if (firstVal === null || firstVal <= 0) {
if (firstVal !== null) dialog.error("Must be > 0 Ohms", true);
return;
}
resistors.push({ val: firstVal, pos: "S" });
renderBuilder();
while (true) {
if (keyboard.getSelPress(50)) {
var nextVal = getNumberInput("R" + (resistors.length + 1) + " Value (e.g. 4.7k):");
if (nextVal !== null && nextVal > 0) {
var posChoice = "S";
while (true) {
display.fill(BG);
display.setTextSize(2);
display.setTextColor(HEADER);
display.drawString("R" + (resistors.length + 1) + ": " + formatUnit(nextVal, "Ohm"), 10, 15);
display.setTextSize(1);
display.setTextColor(TEXT);
display.drawString("Select position relative to network:", 10, 50);
display.setTextSize(2);
display.setTextColor(posChoice === "S" ? ACCENT : MUTED);
display.drawString((posChoice === "S" ? "> " : "  ") + "Series (+)", 15, 78);
display.setTextColor(posChoice === "P" ? ACCENT : MUTED);
display.drawString((posChoice === "P" ? "> " : "  ") + "Parallel (||)", 15, 108);
display.setTextSize(1);
display.setTextColor(MUTED);
display.drawString("Rotate: Switch | Click: Confirm", 10, 150);
var confirmed = false;
while (true) {
if (keyboard.getNextPress(50) || keyboard.getPrevPress(50)) {
posChoice = (posChoice === "S") ? "P" : "S";
break;
}
if (keyboard.getSelPress(50)) {
confirmed = true;
break;
}
delay(20);
}
if (confirmed) break;
}
resistors.push({ val: nextVal, pos: posChoice });
} else if (nextVal !== null) {
dialog.error("Must be > 0 Ohms", true);
}
renderBuilder();
}
if (keyboard.getNextPress(50) || keyboard.getPrevPress(50)) {
if (resistors.length > 0) {
resistors.pop();
renderBuilder();
}
}
if (keyboard.getEscPress(50)) {
if (resistors.length > 0) {
var saveAns = dialog.choice(["Save Network & Exit", "Discard & Exit"]);
if (saveAns && saveAns.indexOf("Save") !== -1) {
appendLog("Network", "Req=" + formatUnit(rTotal, "Ohm") + " [" + circuitStr + "]");
}
}
break;
}
delay(20);
}
}
// ==========================================
// 4. VOLTAGE DIVIDER (Vout = Vin * R2 / (R1 + R2))
// ==========================================
function runVoltageDivider() {
var vin = getNumberInput("Input Voltage Vin (e.g. 5, 12):");
if (vin === null) return;
var r1 = getNumberInput("Top Resistor R1 (e.g. 10k):");
if (r1 === null || r1 < 0) return;
var r2 = getNumberInput("Bottom Resistor R2 (e.g. 4.7k):");
if (r2 === null || r2 < 0) return;
if (r1 + r2 === 0) {
dialog.error("R1 + R2 cannot be 0", true);
return;
}
var vout = vin * (r2 / (r1 + r2));
var idleCurrent = vin / (r1 + r2);
var ratioPct = (r2 / (r1 + r2)) * 100;
display.fill(BG);
display.setTextSize(1);
display.setTextColor(HEADER);
display.drawString("Voltage Divider (Unloaded)", 10, 10);
display.setTextSize(2);
display.setTextColor(ACCENT);
display.drawString("Vout: " + formatUnit(vout, "V"), 10, 34);
display.setTextSize(1);
display.setTextColor(TEXT);
display.drawString("Vin: " + formatUnit(vin, "V") + " (" + ratioPct.toFixed(1) + "%)", 10, 70);
display.drawString("R1: " + formatUnit(r1, "Ohm") + " | R2: " + formatUnit(r2, "Ohm"), 10, 88);
display.drawString("Quiescent I: " + formatUnit(idleCurrent, "A"), 10, 106);
var logStr = "Vin=" + formatUnit(vin, "V") + " -> Vout=" + formatUnit(vout, "V") + " (R1=" + formatUnit(r1, "Ohm") + ", R2=" + formatUnit(r2, "Ohm") + ")";
waitForResultAction("Divider", logStr);
}
// ==========================================
// 5. LED CURRENT-LIMITING RESISTOR SIZER
// ==========================================
function runLedCalculator() {
var vs = getNumberInput("Supply Voltage Vs (e.g. 3.3, 5, 12):");
if (vs === null || vs <= 0) return;
var vf = getNumberInput("LED Forward Vf (e.g. 2.0, 3.2):");
if (vf === null || vf < 0) return;
if (vf >= vs) {
dialog.error("Supply Vs must exceed LED Vf!", true);
return;
}
var iLed = getNumberInput("Target Current I (e.g. 20m, 10m):");
if (iLed === null || iLed <= 0) return;
var exactR = (vs - vf) / iLed;
var stdR = getNearestE24(exactR);
var actualI = (vs - vf) / stdR;
var pResistor = (vs - vf) * actualI;
display.fill(BG);
display.setTextSize(1);
display.setTextColor(HEADER);
display.drawString("LED Resistor Sizer", 10, 10);
display.setTextSize(2);
display.setTextColor(ACCENT);
display.drawString("Use: " + formatUnit(stdR, "Ohm"), 10, 32);
display.setTextSize(1);
display.setTextColor(TEXT);
display.drawString("Exact Calc: " + formatUnit(exactR, "Ohm"), 10, 68);
display.drawString("Actual LED I: " + formatUnit(actualI, "A"), 10, 86);
display.drawString("Resistor Power: " + formatUnit(pResistor, "W"), 10, 104);
if (pResistor > 0.25) {
display.setTextColor(WARN);
display.drawString("WARN: >0.25W! Use 0.5W+ part", 10, 124);
} else if (pResistor > 0.125) {
display.setTextColor(WARN);
display.drawString("Note: Use 1/4W (0.25W) part", 10, 124);
} else {
display.setTextColor(MUTED);
display.drawString("Safe for 1/8W or 1/4W resistor", 10, 124);
}
var logStr = "Vs=" + vs + "V, Vf=" + vf + "V -> E24 R=" + formatUnit(stdR, "Ohm") + " (" + formatUnit(actualI, "A") + ")";
waitForResultAction("LED Sizer", logStr);
}
// ==========================================
// 6. 4-BAND / 5-BAND RESISTOR COLOR DECODER
// ==========================================
function runColorCodeDecoder() {
var BAND_COLORS = [
{ name: "Black",  digit: 0, mult: 1,          tol: null,    rgb: display.color(20, 20, 20) },
{ name: "Brown",  digit: 1, mult: 10,         tol: "+/-1%",  rgb: display.color(139, 69, 19) },
{ name: "Red",    digit: 2, mult: 100,        tol: "+/-2%",  rgb: display.color(220, 30, 30) },
{ name: "Orange", digit: 3, mult: 1000,       tol: null,    rgb: display.color(255, 130, 0) },
{ name: "Yellow", digit: 4, mult: 10000,      tol: null,    rgb: display.color(245, 220, 20) },
{ name: "Green",  digit: 5, mult: 100000,     tol: "+/-0.5%",rgb: display.color(30, 180, 60) },
{ name: "Blue",   digit: 6, mult: 1000000,    tol: "+/-0.25%",rgb: display.color(40, 100, 240) },
{ name: "Violet", digit: 7, mult: 10000000,   tol: "+/-0.1%",rgb: display.color(160, 60, 220) },
{ name: "Grey",   digit: 8, mult: 100000000,  tol: "+/-0.05%",rgb: display.color(130, 130, 130) },
{ name: "White",  digit: 9, mult: 1000000000, tol: null,    rgb: display.color(250, 250, 250) },
{ name: "Gold",   digit: null, mult: 0.1,     tol: "+/-5%",  rgb: display.color(218, 175, 45) },
{ name: "Silver", digit: null, mult: 0.01,    tol: "+/-10%", rgb: display.color(192, 192, 200) }
];
// Valid indices per band role
var DIGIT_IDXS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
var MULT_IDXS  = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
var TOL_IDXS   = [1, 2, 5, 6, 7, 8, 10, 11]; // Brown, Red, Green, Blue, Violet, Grey, Gold, Silver
var isFiveBand = false;
// Default 4-band: Yellow(4), Violet(7), Red(x100), Gold(+/-5%) = 4.7 kOhm
var b1 = 4, b2 = 7, b3 = 0, multPos = 2, tolPos = 6;
var activeSlot = 0; // 0:Mode, 1..4 (or 1..5):Bands, last:Save
function computeResistance() {
var d1 = BAND_COLORS[DIGIT_IDXS[b1]].digit;
var d2 = BAND_COLORS[DIGIT_IDXS[b2]].digit;
var d3 = BAND_COLORS[DIGIT_IDXS[b3]].digit;
var mult = BAND_COLORS[MULT_IDXS[multPos]].mult;
var tol = BAND_COLORS[TOL_IDXS[tolPos]].tol;
var ohms = isFiveBand ? ((d1 * 100 + d2 * 10 + d3) * mult) : ((d1 * 10 + d2) * mult);
return { ohms: ohms, tol: tol };
}
function drawDecoder() {
display.fill(BG);
var res = computeResistance();
// Top Value Readout
display.setTextSize(2);
display.setTextColor(ACCENT);
display.drawString(formatUnit(res.ohms, "Ohm") + " " + res.tol, 10, 6);
// Mode Toggle Header
display.setTextSize(1);
display.setTextColor(activeSlot === 0 ? WARN : HEADER);
display.drawString((activeSlot === 0 ? "> " : "  ") + "Mode: " + (isFiveBand ? "5-Band" : "4-Band") + (activeSlot === 0 ? " (Turn to choose)" : ""), 10, 28);
// Draw Visual Resistor Body on Screen
var bodyColor = isFiveBand ? display.color(110, 175, 210) : display.color(215, 185, 135);
display.drawFillRect(25, 58, 270, 4, display.color(180, 180, 180)); // Wire leads
display.drawFillRect(65, 44, 190, 32, bodyColor); // Resistor body
display.drawRect(65, 44, 190, 32, display.color(255, 255, 255));
// Collect current band color indices & labels
var bandIndices = isFiveBand
? [DIGIT_IDXS[b1], DIGIT_IDXS[b2], DIGIT_IDXS[b3], MULT_IDXS[multPos], TOL_IDXS[tolPos]]
: [DIGIT_IDXS[b1], DIGIT_IDXS[b2], MULT_IDXS[multPos], TOL_IDXS[tolPos]];
var bandX = isFiveBand ? [82, 110, 138, 168, 224] : [85, 120, 155, 222];
for (var i = 0; i < bandIndices.length; i++) {
var cObj = BAND_COLORS[bandIndices[i]];
display.drawFillRect(bandX[i], 45, 14, 30, cObj.rgb);
// Draw selection pointer under active band
if (activeSlot === i + 1) {
display.drawFillRect(bandX[i], 80, 14, 4, WARN);
}
}
// Active Band Name & Role Label
var totalSlots = isFiveBand ? 6 : 5; // 0=Mode, 1..N=Bands, last=Save
display.setTextColor(TEXT);
if (activeSlot >= 1 && activeSlot <= bandIndices.length) {
var selBand = BAND_COLORS[bandIndices[activeSlot - 1]];
var roleName = "Digit " + activeSlot;
if ((!isFiveBand && activeSlot === 3) || (isFiveBand && activeSlot === 4)) roleName = "Multiplier";
if (activeSlot === bandIndices.length) roleName = "Tolerance";
display.drawString("Selected: Band " + activeSlot + " (" + roleName + ") = " + selBand.name, 10, 94);
} else if (activeSlot === totalSlots) {
display.setTextColor(ACCENT);
display.drawString("> [Click here to Save Result to SD Card]", 10, 94);
} else {
display.drawString("Selected: Band Count Mode", 10, 94);
}
// Controls Guide
display.setTextColor(MUTED);
display.drawString(activeSlot === 0 ? "[Turn] Choose 4/5-band mode | [Click] Confirm" : "[Turn] Change Color  |  [Click] Next Band", 10, 126);
display.drawString("[Back] Exit Decoder", 10, 142);
}
drawDecoder();
while (true) {
var maxSlot = isFiveBand ? 6 : 5;
// Click confirms the mode, advances bands, or saves the result
if (keyboard.getSelPress(50)) {
if (activeSlot === 0) {
activeSlot = 1;
} else if (activeSlot === maxSlot) {
var rCalc = computeResistance();
var bandNames = [];
var idxs = isFiveBand
? [DIGIT_IDXS[b1], DIGIT_IDXS[b2], DIGIT_IDXS[b3], MULT_IDXS[multPos], TOL_IDXS[tolPos]]
: [DIGIT_IDXS[b1], DIGIT_IDXS[b2], MULT_IDXS[multPos], TOL_IDXS[tolPos]];
for (var k = 0; k < idxs.length; k++) bandNames.push(BAND_COLORS[idxs[k]].name);
appendLog("ColorCode", formatUnit(rCalc.ohms, "Ohm") + " " + rCalc.tol + " (" + bandNames.join("-") + ")");
activeSlot = 1;
} else {
activeSlot = (activeSlot + 1) % (maxSlot + 1);
}
drawDecoder();
}
// Rotate changes value of currently active slot
var nextP = keyboard.getNextPress(50);
var prevP = keyboard.getPrevPress(50);
if (nextP || prevP) {
var dir = nextP ? 1 : -1;
if (activeSlot === 0) {
isFiveBand = !isFiveBand;
} else if (activeSlot === 1) {
b1 = (b1 + dir + DIGIT_IDXS.length) % DIGIT_IDXS.length;
} else if (activeSlot === 2) {
b2 = (b2 + dir + DIGIT_IDXS.length) % DIGIT_IDXS.length;
} else if (isFiveBand && activeSlot === 3) {
b3 = (b3 + dir + DIGIT_IDXS.length) % DIGIT_IDXS.length;
} else if ((!isFiveBand && activeSlot === 3) || (isFiveBand && activeSlot === 4)) {
multPos = (multPos + dir + MULT_IDXS.length) % MULT_IDXS.length;
} else if ((!isFiveBand && activeSlot === 4) || (isFiveBand && activeSlot === 5)) {
tolPos = (tolPos + dir + TOL_IDXS.length) % TOL_IDXS.length;
} else if (activeSlot === maxSlot) {
activeSlot = 1;
}
drawDecoder();
}
if (keyboard.getEscPress(50)) break;
delay(20);
}
}
// ==========================================
// 7. VIEW / CLEAR SAVED SD CARD HISTORY
// ==========================================
function runViewHistory() {
var content = "";
try {
content = storage.read({ fs: null, path: LOG_FILE });
} catch (e) {
content = "";
}
if (!content || content === "") {
dialog.info("No saved calculations yet.\nTurn dial on any result screen to save!", true);
return;
}
var action = dialog.choice(["View Saved History", "Clear History File", "Back"]);
if (!action || action === "Back") return;
if (action === "Clear History File") {
try {
storage.remove({ fs: null, path: LOG_FILE });
dialog.success("History cleared!", true);
} catch (err) {
dialog.error("Could not delete log", true);
}
return;
}
dialog.viewText(content, "Saved Calculations (" + LOG_FILE + ")");
}
// ==========================================
// MAIN APPLICATION LOOP
// ==========================================
drawMainMenu();
while (true) {
if (keyboard.getNextPress(50)) {
selectedIdx = (selectedIdx + 1) % menuItems.length;
drawMainMenu();
}
if (keyboard.getPrevPress(50)) {
selectedIdx = (selectedIdx - 1 + menuItems.length) % menuItems.length;
drawMainMenu();
}
if (keyboard.getSelPress(50)) {
if (selectedIdx === 0) runOhmsLaw();
if (selectedIdx === 1) runPowerCalc();
if (selectedIdx === 2) runResistorCalc();
if (selectedIdx === 3) runVoltageDivider();
if (selectedIdx === 4) runLedCalculator();
if (selectedIdx === 5) runColorCodeDecoder();
if (selectedIdx === 6) runViewHistory();
if (selectedIdx === 7) break;
drawMainMenu();
}
if (keyboard.getEscPress(50)) {
break;
}
delay(20);
}


