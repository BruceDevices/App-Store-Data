var dialog = require("dialog");
var storage = require("storage");
var display = require("display");
var keyboard = require("keyboard");

function pick(chars) {
    return chars.charAt(Math.floor(Math.random() * chars.length));
}

var filename = dialog.prompt("Filename", 64, "Enter a filename, for example password.txt");

if (!filename) {
    console.log("Save cancelled.");
} else if (filename.indexOf("/") !== -1 || filename.indexOf("\\") !== -1) {
    dialog.error("Enter a filename only, not a folder path.");
} else {
    if (filename.slice(-4).toLowerCase() !== ".txt") {
        filename += ".txt";
    }

    var lowercase = "abcdefghijklmnopqrstuvwxyz";
    var uppercase = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var numbers = "0123456789";
    var symbols = "!@#$%^&*()-_=+[]{};:,.<>?";

    var all = lowercase + uppercase + numbers + symbols;
    var password = pick(lowercase) + pick(uppercase) + pick(numbers) + pick(symbols);

    for (var i = 4; i < 12; i++) {
        password += pick(all);
    }

    var chars = password.split("");
    for (var i = chars.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var temp = chars[i];
        chars[i] = chars[j];
        chars[j] = temp;
    }
    password = chars.join("");

    var sdCardReady = false;
    try {
        storage.readdir({ fs: "sd", path: "/" });
        sdCardReady = true;
    } catch (error) {
        console.log("SD card access check failed: " + error);
    }

    if (!sdCardReady) {
        dialog.error("Cannot access the SD card. Check that it is inserted and mounted.");
    } else {
        var path = { fs: "sd", path: "/" + filename };
        var contents = password + "\n";
        var writeSucceeded = storage.write(path, contents, "w");
        var verified = false;

        try {
            verified = storage.read(path) === contents;
        } catch (readError) {
            console.log("Could not verify saved file: " + readError);
        }

        if (verified) {
            display.fill(0);
            display.setTextColor(display.color(255, 255, 255));
            display.setTextAlign("center", "middle");
            display.setTextSize(1);
            display.drawString("Password saved", display.width() / 2, 20);
            display.setTextSize(3);
            display.drawString(password, display.width() / 2, display.height() / 2);
            display.setTextSize(1);
            display.drawString("Press any button to exit", display.width() / 2, display.height() - 12);

            delay(300);
            while (!keyboard.getAnyPress()) {
                delay(50);
            }
        } else {
            console.log("storage.write returned: " + writeSucceeded);
            dialog.error("Could not verify the saved password file. Check the file contents on the SD card.");
        }
    }
}
