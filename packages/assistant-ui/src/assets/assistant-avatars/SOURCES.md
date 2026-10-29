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

原作来源、作者、年代和研究用图片的 SHA-256 记录在 `manifest.json`。其中 `original.file` 是设计研究图片的文件名，不是产品资源路径。原作下载元数据及各轮绘稿留存在原型目录 `wanex-design-v5-classical-avatars` 中。来源站点在取样时将相关作品标记为公版。

达·芬奇以莫尔根的 1817 年身后版画为造型参考，采用软帽与长须发；原版画为单色，头像的颜色是设计配色，不代表真实外貌的确证。梵高参考《包扎着耳朵的自画像》。各头像统一为平面、圆润的人物插画，不声称写实复刻。

SVG 经 Vite 作为内置图片打包，仅允许应用声明的八个 ID；用户配置不能提供 SVG 内容或外部 URL。人物头像与导航、权限等界面图标分开。
