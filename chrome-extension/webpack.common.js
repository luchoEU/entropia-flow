const path = require("path");
const webpack = require('webpack');
const NodePolyfillPlugin = require("node-polyfill-webpack-plugin")

module.exports = {
  entry: {
    view: path.join(__dirname, "src/view/index.tsx"),
    background: path.join(__dirname, "src/background/background.ts"),
    'definition-reset': path.join(__dirname, "src/stream/definitionResetDocument.ts"),
    'content-entropia-flow': path.join(__dirname, "src/content/content-entropia-flow.ts")
  },
  output: {
    path: path.join(__dirname, "dist"),
    filename: "[name].js"
  },
  module: {
    rules: [
      { resourceQuery: /worker-source/, type: 'asset/source' },
      {
        exclude: /node_modules/,
        test: /\.tsx?$/,
        use: {
          loader: "ts-loader",
          options: {
            configFile: path.join(__dirname, "tsconfig.extension.json"),
          }
        }
      },
      {
        exclude: /node_modules/,
        test: /\.scss$/,
        use: [
          {
            loader: "style-loader" // Creates style nodes from JS strings
          },
          {
            loader: "css-loader" // Translates CSS into CommonJS
          },
          {
            loader: "sass-loader" // Compiles Sass to CSS
          }
        ]
      },
      {
          test: /\.css$/i,
          use: ['style-loader', 'css-loader'],
      },
      {
        test: /\.(png|jpg|jpeg|gif|svg)$/,
        use: [
          {
            loader: 'url-loader',
            options: {
              limit: 819200, // Files smaller than 800 KB will be inlined as Base64
            }
          }
        ]
      }
    ]
  },
  resolve: {
    extensions: [".ts", ".tsx", ".js", ".json"],
    fallback: {
      fs: false,
      child_process: false,
      process: require.resolve('process/browser'),
    }
  },
  plugins: [
    new NodePolyfillPlugin(),
    new webpack.ProvidePlugin({ process: 'process/browser' })
  ]
};
