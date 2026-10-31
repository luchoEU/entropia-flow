const path = require('path');

module.exports = {
  entry: {
    app: './src/app.ts',
    settings: './src/settings.ts',
    layoutEditor: './src/layoutEditor.ts',
    layoutManager: './src/layoutManager.ts',
    designSystems: './src/designSystems.ts',
    streamView: './src/streamView.ts',
    menuTest: './src/menuTest.ts',
    updateProgress: './src/updateProgress.ts',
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
