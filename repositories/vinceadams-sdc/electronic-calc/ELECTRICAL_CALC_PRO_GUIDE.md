# Electronics Calculator for Bruce JS Interpreter

This guide covers `electrical_calc-pro-ext-2.js`, an electronics calculator for Bruce firmware's JavaScript Interpreter, including the Ohm's Law menu and the 4-/5-band resistor decoder.

## Installation

1. Copy `electrical_calc-pro-ext-2.js` to the Bruce device, for example into `/BruceJS/` on the SD card, or upload it using Bruce's WebUI.
2. Open **Others > JS Interpreter** and run the script.
3. Use the rotary dial and center button to navigate. The Back button returns to the previous menu or exits the app.

Menu names can vary slightly between Bruce firmware versions. See the [Bruce JavaScript Interpreter documentation](https://wiki.bruce.computer/interpreter/) for interpreter details.

## Controls and number entry

- **Rotate the dial:** Move through menus or change the highlighted value.
- **Press the dial (Enter/Select):** Open a menu item, confirm a choice, or advance through a screen.
- **Back/Escape:** Return to the previous screen or exit the current tool.
- **Calculation result screens:** Turn the dial to save the result to the history file. Press Enter or Back to return to the menu.

Enter electrical quantities in base units: volts, amps, and ohms. The input helper also accepts these suffixes:

| Suffix | Multiplier | Example |
| --- | ---: | --- |
| `p` | 10^-12 | `10p` |
| `n` | 10^-9 | `10n` |
| `u` | 10^-6 | `4.7u` |
| `m` | 10^-3 | `20m` |
| `k` or `K` | 10^3 | `4.7k` |
| `M` | 10^6 | `1M` |
| `G` | 10^9 | `1G` |

Use a period for decimals. Do not append unit names; for example, enter `5`, not `5V`. Suffix case matters: `m` means milli, while `M` means mega.

## Main menu

### 1. Ohm's Law (V, I, R)

Choose which quantity to solve for, then enter the other two:

- **Voltage:** `V = I × R`
- **Current:** `I = V ÷ R`
- **Resistance:** `R = V ÷ I`

The result screen also shows the other values and power (`P = V × I`). Resistance must not be zero when solving for current, and current must not be zero when solving for resistance.

**Example:** To find current through a 10 kΩ resistor connected to 12 V, choose **Solve for Current**, enter `12` for voltage and `10k` for resistance. The result is `1.2 mA`.

### 2. Power / Watts (V, I)

Enter voltage and current. The app calculates:

- Power: `P = V × I`
- Implied load resistance: `R = V ÷ I` (shown when current is nonzero)

**Example:** `12` V and `250m` A gives `3 W` and an implied load of `48 Ω`.

### 3. Resistor Network (S/P)

1. Enter the first resistor value. It must be greater than zero.
2. Press Enter to add another resistor.
3. Enter its value, then rotate the dial to choose **Series (+)** or **Parallel (||)** and press Enter to confirm.
4. The display updates the equivalent resistance and network expression after each addition.
5. On the network screen, rotate the dial to remove the most recently added resistor.
6. Press Back to exit; the app offers a save/discard choice.

Series resistances add together. For a parallel addition, the new resistor is combined with the equivalent resistance already calculated.

### 4. Voltage Divider

Enter input voltage (`Vin`), top resistor (`R1`), and bottom resistor (`R2`). The app calculates the unloaded output:

`Vout = Vin × R2 ÷ (R1 + R2)`

It also displays the output ratio and divider current. The result assumes no load is connected to the output.

### 5. LED Resistor Sizer

Enter the supply voltage (`Vs`), LED forward voltage (`Vf`), and target current. The app calculates the exact resistance, rounds up to an E24 standard resistor value, and reports the resulting current and resistor power.

The supply voltage must exceed the LED forward voltage, and the target current must be greater than zero. Pay attention to the displayed resistor power warning and choose a resistor with an adequate power rating.

**Example:** `Vs = 5`, `Vf = 2`, and `I = 20m` gives an exact resistance of `150 Ω`.

### 6. Resistor Color Decoder

1. When the mode row is highlighted, rotate the dial to choose **4-Band** or **5-Band**, then press Enter to confirm.
2. Rotate the dial to change the color of the highlighted band.
3. Press Enter to move to the next band.
4. After the tolerance band, press Enter to highlight **Save Result**; press Enter again to save it to history.
5. Press Back to exit the decoder.

Band order:

- **4-band:** first digit, second digit, multiplier, tolerance.
- **5-band:** first digit, second digit, third digit, multiplier, tolerance.

The decoder starts with a 4-band value of 4.7 kΩ ±5%.

### 7. View Saved History

Open this item to view saved calculations or clear the history file. Calculation results can be added to history by turning the dial on a result screen.

### 8. Exit App

Select this item or press Back from the main menu to exit.

## Saved calculations

The app stores calculation history in `/calc_history.txt` using Bruce's storage API. The firmware selects the available filesystem; storage may be on the SD card or the device's internal filesystem.

## Troubleshooting

- If an input is rejected, check that it contains a number and, if used, one supported suffix from the table above.
- Use `m` for milli and uppercase `M` for mega.
- If the app exits a calculation after a blank or cancelled prompt, reopen that menu item and enter the values again.
- If history appears empty, save a calculation from its result screen first.

## Known limitation in this script version

The network exit and history menus use `dialog.choice()`. Bruce's API documentation describes this function as returning a numeric option index, while this script currently compares the result to option text. Those menu actions may not behave as labeled on firmware that returns numeric indices.
