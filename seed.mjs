const link = (id, name, url) => ({ id, kind: 'link', name, url })
const step = (id, name, description, ...resources) => ({ id, name, description, resources })

const credits = link('credits', '积分申请表格', 'https://www.kdocs.cn/l/cn1VfPQTdmLD')
const collection = link('collection', 'S级资料收集', 'https://www.kdocs.cn/l/cdoGvp8n4moq')

export const initialProjects = [
  {
    id: 'domestic',
    name: '下沉剧制作',
    description: '从选剧本、人物资产审核，到成片打包与总表登记。',
    steps: [
      step('script', '选剧本', '在 OPC 剧本库里选择这一批要制作的剧本。',
        link('opc', 'OPC剧本库', 'https://docs.qq.com/sheet/DTmh6VGFraEZJWkJU?tab=BB08J2')),
      step('assets', '制作人物资产并送审', '完成人物资产图，填写本批次发放的资产审核表。'),
      step('points', '申请剧集制作积分', '资产图审核通过后申请第一集制作积分，后续剧集也在同一张表申请。', credits),
      step('package', '成片打包与提交', '所有剧集审核通过后，在百度网盘打包，并提交到对应批次的打包表。',
        link('batch-07', '第七批打包', 'https://www.kdocs.cn/l/cbfpO0WOjbR1')),
      step('final', '填写总表', '对应批次提交经老师审核通过后，再填写 S 级资料收集总表。', collection)
    ]
  },
  {
    id: 'overseas',
    name: '出海短剧',
    description: '先查阅海外标准，再按出海项目的剧本库和批次表推进制作。',
    learning: step('standards', '项目学习素材', '海外制作标准和参考学习文档。',
      link('feishu', '海外标准链接', 'https://daoguyujia.feishu.cn/wiki/WDcLwU2lRi4BMSkxn66cEQsUnRd')),
    steps: [
      step('script', '选剧本', '在海外剧本库选择出海短剧剧本。',
        link('global-scripts', '海外剧本', 'https://docs.qq.com/smartsheet/DRUxaS1FneE9BVXVH?tab=t00i2h')),
      step('assets', '制作人物资产并送审', '完成人物资产图，填写本批次发放的资产审核表。'),
      step('points', '申请剧集制作积分', '资产图审核通过后申请第一集制作积分，后续剧集也在同一张表申请。', credits),
      step('package', '成片打包与提交', '所有剧集审核通过后，在百度网盘打包，并提交到出海短剧对应批次的打包表。'),
      step('final', '填写总表', '对应批次提交经老师审核通过后，再填写 S 级资料收集总表。', collection)
    ]
  },
  {
    id: 'pugc',
    name: 'PUGC 原创',
    description: '完成原创视频后，使用 PUGC 原创审核表提交。',
    steps: [
      step('submit', '提交原创视频', '视频做好后，填写 PUGC 原创审核表提交审核。',
        link('pugc-form', 'PUGC原创审核表', 'https://docs.qq.com/smartsheet/DRW5xcXZrc3JiaHhT?tab=t00i2h'))
    ]
  }
]
