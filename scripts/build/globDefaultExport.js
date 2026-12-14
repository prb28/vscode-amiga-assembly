// vscode-tmgrammar-test is made for glob 7 and calls the default export of the module.
// The recent versions of glob, without known vulnerability, only have named exports.
const glob = require('glob');
glob.default = glob.glob;
