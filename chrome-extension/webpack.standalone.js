const common = require('./webpack.stream.js');
const path = require('path');
const NodePolyfillPlugin = require('node-polyfill-webpack-plugin');

module.exports = {
  ...common,
  entry: { standaloneStream: path.join(__dirname, 'src/stream/standaloneStream.ts') },
  output: { ...common.output, library: 'StandaloneStream', chunkFilename: 'standalone-chunks/[name].js' },
  plugins: [...common.plugins, new NodePolyfillPlugin()],
};
