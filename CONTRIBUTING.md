# 参与 CrewMesh 开发

欢迎提交问题、文档修正和代码改进。在提出较大的界面或接口变更前，可以先在 [GitHub Issues](https://github.com/Hubujiu/CrewMesh/issues) 说明使用场景和预期行为。

## 本地验证

使用 Node.js 24 或更新版本。桌面开发所需后端按[部署指南](docs/guide.md#部署个人或团队后端)启动。

```sh
npm ci
npm run check:boundaries
npm run lint
npm run typecheck
npm test
```

界面改动可用 `npm run dev` 验证，Windows 打包可用 `npm run package:win`。更多测试入口见 [package.json](package.json)，模块边界见[架构地图](docs/architecture.md)。

提交 PR 时说明改动解决的问题、复现或验证步骤，以及受影响的平台。界面变动可以附上使用示例数据的截图。提交公开日志或截图前请移除凭据、个人信息和工作区内容。
