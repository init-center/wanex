# 助手头像素材来源

产品使用八张为 Wanex 独立绘制的 SVG，保持已确认设计稿的原始字节。没有复制竞品的 SVG 路径。下表列出人物造型的具体参考作品；产品不打包原作图片、裁切图或设计对照页面。

| 头像 | 参考作品 | 作者 | 年代与说明 | 原作文件页 |
| --- | --- | --- | --- | --- |
| 戴珍珠耳环的少女 | Girl with a Pearl Earring | 约翰内斯·维米尔 | 约1665 | [来源](https://commons.wikimedia.org/wiki/File:1665_Girl_with_a_Pearl_Earring.jpg) |
| 蒙娜丽莎 | Mona Lisa | 列奥纳多·达·芬奇 | 16世纪初 | [来源](https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg) |
| 达·芬奇 | Leonardo da Vinci | Raphael Morghen（拉斐尔·莫尔根） | 1817；身后版画肖像，LACMA 19.4.22 | [图像来源](https://commons.wikimedia.org/wiki/File:Leonardo_da_Vinci_LACMA_19.4.22.jpg) · [馆藏记录](https://collections.lacma.org/node/228900) |
| 伦勃朗 | Self-portrait | 伦勃朗·范·莱因 | 1659 | [来源](https://commons.wikimedia.org/wiki/File:Rembrandt_van_Rijn_-_Self-Portrait_-_Google_Art_Project.jpg) |
| 梵高 | Self-Portrait with Bandaged Ear | 文森特·梵高 | 1889年1月；考陶尔德收藏 | [来源](https://commons.wikimedia.org/wiki/File:Vincent_van_Gogh_-_Self-portrait_with_bandaged_ear_(1889,_Courtauld_Institute).jpg) |
| 阿达 | Portrait of Ada King, Countess of Lovelace | 阿尔弗雷德·爱德华·沙隆 | 约1840 | [来源](https://commons.wikimedia.org/wiki/File:Ada_Lovelace_portrait.jpg) |
| 贝多芬 | Beethoven with the manuscript of the Missa solemnis | 约瑟夫·卡尔·施蒂勒 | 1820 | [来源](https://commons.wikimedia.org/wiki/File:Joseph_Karl_Stieler%27s_Beethoven_mit_dem_Manuskript_der_Missa_solemnis.jpg) |
| 牛顿 | Portrait of Sir Isaac Newton | 戈弗雷·克内勒 | 1689 | [来源](https://commons.wikimedia.org/wiki/File:Portrait_of_Sir_Isaac_Newton,_1689_(brightened).jpg) |

原作来源、作者、年代和最初研究用图片的 SHA-256 记录在 `manifest.json`。其中 `original.file` 是设计研究图片的文件名，不是产品资源路径；`drawing` 记录当前画稿版本与 SVG 哈希。后续研究采用不同分辨率的参考图时，另在独立研究记录中保存，不覆盖历史来源哈希。来源站点在取样时将相关作品标记为公版。

达·芬奇以莫尔根的 1817 年身后版画为造型参考，采用软帽与长须发；原版画为单色，头像的颜色是设计配色，不代表真实外貌的确证。梵高参考考陶尔德收藏的 1889 年自画像。各头像统一为平面、圆润的人物插画，不声称写实复刻。

## 当前画稿与复用总结

2026-11-04 经设计稿对照后接入：珍珠少女采用 `wrap-folds`，其余七位采用 `materials-v2`。
独立研究目录为 `wanex-avatar-master-study/collection-study`；原作、上轮和 Nuphos 的对照仅用于
研究，不进入产品。Nuphos 用于比较完成度；人物结构回到原作判断，未复制其路径。

| 人物 | 当前造型取舍 |
| --- | --- |
| 珍珠少女 | 蓝巾以宽受光面、侧转暗面和少量局部褶影交代包裹体积；保留金色垂布与珍珠间距，珍珠连接来自侧脸下方 |
| 蒙娜丽莎 | 中分长发左右不对称，薄纱只留在外缘，移除肩领；无嘴表情省略了原作微笑 |
| 达·芬奇 | 柔软折帽、侧发与下颌展开的胡须分别塑形，减少贯穿上下的重复细亮条 |
| 伦勃朗 | 宽软帽以折面和下垂边缘表达体积，短灰鬓发配略偏转的圆脸，不添加其他作品中的红帽饰 |
| 梵高 | 蓝布帽冠与深色毛皮翻边分开；不规则短毛簇、聚合暗面与局部亮面表现毛皮，保留白绷带和小绿领 |
| 阿达 | 重建侧卷与头顶的连接，缩细两条额带，花瓣不对称叠压，披纱放松垂落，移除肩领 |
| 贝多芬 | 移除眉毛与肩部底座，以翻卷灰发、白领和红领巾承担身份 |
| 牛顿 | 长发分为披落、转折和回卷，左右走向不同；仅留少量白领 |

系列统一的是圆润曲线、细长圆头眼睛、无眉无嘴、色面层次与视觉重量。每个人物重新决定
脸型、朝向、材质、遮挡和配饰连接，不机械套用同一张脸。先确认大形与连接，再分宽明暗面，
最后补局部细节；不同材质不能复用同一种等距条纹。衣领只在帮助辨识时保留。

每轮同时检查完整头像、24/32/48px 实际尺寸、局部放大以及深浅背景。24px 主要靠轮廓，
毛簇等细节会合并；不能为保留全部细节而把轮廓画碎。阿达侧卷的小尺寸耳形误读、蒙娜丽莎
省略微笑后的辨识度仍是后续审美复核重点，接入不表示这些取舍无需再评估。

SVG 在构建时编译为可信 React 部件；眼睛按语义分组接入原有动作，每个实例独立拥有裁切 ID。
八张 SVG 是唯一画稿源，生成的 TSX 不手改。用户配置只能选应用声明的八个 ID，不能提供 SVG
内容或外部 URL。人物头像与导航、权限等界面图标分开。
