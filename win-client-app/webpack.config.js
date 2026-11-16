const path = require('path');
const webpack = require('webpack');
require('./script/generate-builtin-source-targets').write(path.resolve(__dirname, '..'));

module.exports = {
  plugins: [new webpack.DefinePlugin({
    __ENTROPIA_DEVELOPMENT__: JSON.stringify(process.env.ENTROPIA_DEVELOPMENT_BUILD === '1'),
    __ENTROPIA_CHECKOUT__: JSON.stringify(process.env.ENTROPIA_DEVELOPMENT_BUILD === '1' ? path.resolve(__dirname, '..') : ''),
    __ENTROPIA_NODE__: JSON.stringify(process.env.ENTROPIA_DEVELOPMENT_BUILD === '1' ? process.execPath : ''),
  })],
  entry: {
    app: ['./src/windowsSharedStorage.ts', './src/app.ts'],
    settings: ['./src/windowsSharedStorage.ts', './src/settings.ts'],
    layoutEditor: ['./src/windowsSharedStorage.ts', './src/layoutEditor.ts'],
    layoutManager: ['./src/windowsSharedStorage.ts', './src/layoutManager.ts'],
    designSystems: ['./src/windowsSharedStorage.ts', './src/designSystems.ts'],
    streamView: ['./src/windowsSharedStorage.ts', './src/streamView.ts'],
    menuTest: ['./src/windowsSharedStorage.ts', './src/menuTest.ts'],
    updateProgress: ['./src/windowsSharedStorage.ts', './src/updateProgress.ts'],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        use: 'ts-loader',
        exclude: [/node_modules/, /\.test\.ts$/],
      }
    ]
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  output: {
    filename: '[name].js',
    path: path.resolve(__dirname, 'resources/js'),
  },
  externals: {
    clientStream: 'ClientStream',
    Neutralino: 'Neutralino'
  },
  mode: 'development'
};
