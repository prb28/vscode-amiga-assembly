//@ts-check

'use strict';

const path = require('path');
const webpack = require('webpack');
const CopyPlugin = require('copy-webpack-plugin');

/**@type {import('webpack').Configuration}*/
const config = {
    target: 'node', // vscode extensions run in webworker context for VS Code web 📖 -> https://webpack.js.org/configuration/target/#target

    entry: {
        extension: './src/extension.ts',
        // the uae-dap adapter, run in its own process for WinUAE 6.1 (src/winuae6Debug.ts)
        uaeDapAdapter: 'uae-dap/out/src/debugAdapter.js',
    }, // the entry points of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
    output: {
        // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
        path: path.resolve(__dirname, 'dist'),
        filename: '[name].js',
        libraryTarget: 'commonjs2',
        devtoolModuleFilenameTemplate: '../[resource-path]',
    },
    devtool: 'source-map',
    externals: {
        vscode: 'commonjs vscode', // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
    },
    resolve: {
        // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
        mainFields: ['browser', 'module', 'main'], // look for `browser` entry point in imported node modules
        extensions: ['.ts', '.js'],
        alias: {
            // provides alternate implementation for node module and source files
        },
        fallback: {
            // Webpack 5 no longer polyfills Node.js core modules automatically.
            // see https://webpack.js.org/configuration/resolve/#resolvefallback
            // for the list of Node.js core module polyfills.
        },
    },
    module: {
        rules: [
            {
                test: /\.ts$/,
                exclude: /node_modules/,
                use: [
                    {
                        loader: 'ts-loader',
                    },
                ],
            },
        ],
    },
    plugins: [
        new CopyPlugin({
            patterns: [
                { from: 'node_modules/uae-dap/wasm', to: 'wasm', globOptions: { ignore: ['**/vasmm68k_mot*'] } },
                // the vasm of the extension, for the uaeDapAdapter process
                { from: 'resources/wasm/uaeDapVasm.js', to: 'wasm/vasmm68k_mot', toType: 'file' },
                { from: 'node_modules/uae-dap/bin', to: 'bin' },
            ],
        }),
    ],
};

/** Webview of the profiles @type {import('webpack').Configuration}*/
const profilerViewerConfig = {
    name: 'profilerViewer',
    target: 'web',
    entry: './src/profiler/viewer/client/client.tsx',
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: 'profilerViewer.js',
    },
    // no 'eval' source map: the webview forbids it
    devtool: 'source-map',
    resolve: {
        extensions: ['.ts', '.tsx', '.js'],
        alias: {
            react: 'preact/compat',
            'react-dom': 'preact/compat',
            'react/jsx-runtime': 'preact/jsx-runtime',
        },
    },
    performance: { hints: false },
    module: {
        rules: [
            {
                test: /\.tsx?$/,
                loader: 'ts-loader',
                options: { configFile: path.resolve(__dirname, 'src/profiler/viewer/tsconfig.json') },
            },
            {
                test: /\.css$/,
                use: [
                    'style-loader',
                    { loader: 'css-loader', options: { importLoaders: 1, modules: { auto: /\.module\.css$/i } } },
                ],
            },
            { test: /\.svg$/, loader: 'svg-inline-loader' },
            { test: /\.(vert|frag|md)$/, loader: 'raw-loader' },
        ],
    },
};
module.exports = [config, profilerViewerConfig];
