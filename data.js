/* 数据记录表与参数项定义（“数据记录”“参数补录”“异常记录”页面使用）。
   实验流程正文以 实验过程.md 为准，在网页“编辑文档”中可直接修改。 */
window.PROTOCOL = {
  "meta": {
    "title": "多铜氧化酶重组表达及粗酶液制备",
    "project": "基于机器学习的多铜氧化酶分类和未知功能注释",
    "operator": "冯姿惠",
    "version": "v3.0"
  },
  "records": [
    {
      "id": "r_small",
      "title": "Day 1 小摇记录",
      "columns": [
        {
          "k": "date",
          "l": "接种日期",
          "t": "date"
        },
        {
          "k": "group",
          "l": "组别",
          "t": "select",
          "opts": [
            "实验组",
            "空白组"
          ]
        },
        {
          "k": "tube",
          "l": "管编号",
          "t": "text",
          "ph": "如 E1 / K1"
        },
        {
          "k": "start",
          "l": "开始时间",
          "t": "datetime-local"
        },
        {
          "k": "end",
          "l": "结束时间",
          "t": "datetime-local"
        },
        {
          "k": "look",
          "l": "外观（浑浊/颜色/沉淀）",
          "t": "text"
        },
        {
          "k": "note",
          "l": "备注",
          "t": "text"
        }
      ]
    },
    {
      "id": "r_expand",
      "title": "Day 2 扩培记录",
      "columns": [
        {
          "k": "bottle",
          "l": "瓶号",
          "t": "text"
        },
        {
          "k": "source",
          "l": "小摇来源",
          "t": "text"
        },
        {
          "k": "start",
          "l": "开始时间",
          "t": "datetime-local"
        },
        {
          "k": "end",
          "l": "结束时间",
          "t": "datetime-local"
        },
        {
          "k": "od",
          "l": "OD₆₀₀",
          "t": "number"
        },
        {
          "k": "look",
          "l": "外观",
          "t": "text"
        },
        {
          "k": "note",
          "l": "备注",
          "t": "text"
        }
      ]
    },
    {
      "id": "r_induce",
      "title": "Day 2 诱导记录",
      "columns": [
        {
          "k": "bottle",
          "l": "瓶号",
          "t": "text"
        },
        {
          "k": "time",
          "l": "加样时间",
          "t": "datetime-local"
        },
        {
          "k": "iptg",
          "l": "IPTG 实际加入",
          "t": "text",
          "ph": "体积 / 终浓度"
        },
        {
          "k": "cu",
          "l": "铜盐实际加入",
          "t": "text",
          "ph": "名称 / 体积 / 终浓度"
        },
        {
          "k": "mn",
          "l": "锰盐实际加入",
          "t": "text",
          "ph": "名称 / 体积 / 终浓度"
        },
        {
          "k": "start",
          "l": "诱导开始",
          "t": "datetime-local"
        },
        {
          "k": "end",
          "l": "诱导结束",
          "t": "datetime-local"
        },
        {
          "k": "look",
          "l": "外观",
          "t": "text"
        }
      ]
    },
    {
      "id": "r_harvest",
      "title": "Day 3 收菌与重悬记录",
      "columns": [
        {
          "k": "sample",
          "l": "样品编号",
          "t": "text"
        },
        {
          "k": "source",
          "l": "来源瓶号",
          "t": "text"
        },
        {
          "k": "tubes",
          "l": "分装管数",
          "t": "number"
        },
        {
          "k": "tubevol",
          "l": "每管体积 /mL",
          "t": "number"
        },
        {
          "k": "batch",
          "l": "离心批次（时间/转速/温度）",
          "t": "text"
        },
        {
          "k": "wash",
          "l": "洗涤次数",
          "t": "number"
        },
        {
          "k": "lysis",
          "l": "重悬体积 /mL",
          "t": "number"
        },
        {
          "k": "freeze",
          "l": "冻存时间",
          "t": "datetime-local"
        },
        {
          "k": "note",
          "l": "备注",
          "t": "text"
        }
      ]
    },
    {
      "id": "r_freeze",
      "title": "Day 4 冻融记录",
      "columns": [
        {
          "k": "sample",
          "l": "样品编号",
          "t": "text"
        },
        {
          "k": "cycle",
          "l": "循环",
          "t": "select",
          "opts": [
            "第 1 次",
            "第 2 次",
            "第 3 次"
          ]
        },
        {
          "k": "fstart",
          "l": "冻结开始",
          "t": "datetime-local"
        },
        {
          "k": "fend",
          "l": "解冻完成",
          "t": "datetime-local"
        },
        {
          "k": "state",
          "l": "样品状态",
          "t": "text"
        }
      ]
    },
    {
      "id": "r_sonic",
      "title": "Day 5 超声破碎记录",
      "columns": [
        {
          "k": "sample",
          "l": "样品编号",
          "t": "text"
        },
        {
          "k": "power",
          "l": "功率",
          "t": "text"
        },
        {
          "k": "onoff",
          "l": "工作/间歇",
          "t": "text",
          "ph": "如 5s/5s"
        },
        {
          "k": "total",
          "l": "总时间",
          "t": "text"
        },
        {
          "k": "start",
          "l": "开始时间",
          "t": "datetime-local"
        },
        {
          "k": "end",
          "l": "结束时间",
          "t": "datetime-local"
        },
        {
          "k": "look",
          "l": "外观（变色/起泡/漏液）",
          "t": "text"
        },
        {
          "k": "note",
          "l": "备注",
          "t": "text"
        }
      ]
    },
    {
      "id": "r_clarify",
      "title": "Day 5 低温离心、过滤与氧化记录",
      "columns": [
        {
          "k": "sample",
          "l": "样品编号",
          "t": "text"
        },
        {
          "k": "centrif",
          "l": "离心（转速/时间/温度）",
          "t": "text"
        },
        {
          "k": "vol",
          "l": "过滤收集体积 /mL",
          "t": "number"
        },
        {
          "k": "tubes",
          "l": "分装管数",
          "t": "number"
        },
        {
          "k": "ox",
          "l": "氧化条件（温度/时长）",
          "t": "text"
        },
        {
          "k": "date",
          "l": "完成时间",
          "t": "datetime-local"
        },
        {
          "k": "note",
          "l": "备注",
          "t": "text"
        }
      ]
    }
  ],
  "anomalyColumns": [
    {
      "k": "time",
      "l": "日期和时间",
      "t": "datetime-local"
    },
    {
      "k": "sample",
      "l": "样品编号",
      "t": "text"
    },
    {
      "k": "stage",
      "l": "异常出现阶段",
      "t": "text",
      "ph": "如 超声 / 收菌"
    },
    {
      "k": "fact",
      "l": "观察到的事实",
      "t": "text"
    },
    {
      "k": "params",
      "l": "当时实际参数",
      "t": "text"
    },
    {
      "k": "action",
      "l": "采取的处理",
      "t": "text"
    }
  ],
  "params": [
    {
      "group": "菌株与试剂",
      "fields": [
        {
          "id": "strain",
          "l": "菌株编号",
          "ph": "待核实"
        },
        {
          "id": "ka_type",
          "l": "KA 抗生素种类",
          "ph": "推测卡那霉素"
        },
        {
          "id": "ka_stock",
          "l": "KA 储备液浓度",
          "ph": "待核实"
        },
        {
          "id": "peptone",
          "l": "蛋白胨规格/品牌",
          "ph": "待核实"
        },
        {
          "id": "yeast",
          "l": "酵母提取物规格/品牌",
          "ph": "待核实"
        }
      ]
    },
    {
      "group": "扩培与诱导",
      "fields": [
        {
          "id": "od_check",
          "l": "扩培是否测定 OD₆₀₀",
          "ph": "是/否，若测补录结果"
        },
        {
          "id": "iptg_stock",
          "l": "IPTG 储备液浓度",
          "ph": "待核实（原记录 0.4 M 含义待确认）"
        },
        {
          "id": "iptg_final",
          "l": "IPTG 目标终浓度",
          "ph": "待核实"
        },
        {
          "id": "iptg_calc",
          "l": "IPTG 47.62 μL 计算依据",
          "ph": "待核实"
        },
        {
          "id": "cu_name",
          "l": "铜盐化学名称",
          "ph": "待核实"
        },
        {
          "id": "cu_stock",
          "l": "铜盐储备液浓度",
          "ph": "待核实"
        },
        {
          "id": "cu_final",
          "l": "铜离子目标终浓度",
          "ph": "待核实"
        },
        {
          "id": "mn_name",
          "l": "锰盐化学名称",
          "ph": "待核实"
        },
        {
          "id": "mn_stock",
          "l": "锰盐储备液浓度",
          "ph": "待核实"
        },
        {
          "id": "mn_final",
          "l": "锰离子目标终浓度",
          "ph": "待核实"
        },
        {
          "id": "induce_rpm",
          "l": "诱导培养转速",
          "ph": "是否沿用 150 rpm"
        }
      ]
    },
    {
      "group": "裂解与冻融",
      "fields": [
        {
          "id": "lysis_recipe",
          "l": "Lysis buffer 配方",
          "ph": "待核实"
        },
        {
          "id": "lysis_ph",
          "l": "Lysis buffer pH",
          "ph": "待核实"
        },
        {
          "id": "ly_stock",
          "l": "溶菌酶储备液浓度",
          "ph": "待核实"
        },
        {
          "id": "pmsf_stock",
          "l": "PMSF 储备液浓度",
          "ph": "待核实"
        },
        {
          "id": "ly_incubate",
          "l": "添加剂额外孵育时长",
          "ph": "待核实"
        },
        {
          "id": "freeze_time",
          "l": "每次冻结时长",
          "ph": "待核实"
        },
        {
          "id": "thaw_temp",
          "l": "解冻温度",
          "ph": "待核实"
        },
        {
          "id": "thaw_time",
          "l": "每次解冻时长",
          "ph": "待核实"
        }
      ]
    },
    {
      "group": "超声、离心与过滤",
      "fields": [
        {
          "id": "sonic_power",
          "l": "超声功率",
          "ph": "待核实"
        },
        {
          "id": "sonic_total",
          "l": "超声总时间（20 min 的含义）",
          "ph": "总运行时间/累计有效时间，待核实"
        },
        {
          "id": "sonic_on",
          "l": "工作（打）时间",
          "ph": "待核实"
        },
        {
          "id": "sonic_off",
          "l": "间歇（停）时间",
          "ph": "待核实"
        },
        {
          "id": "rotor",
          "l": "离心转子型号",
          "ph": "待核实"
        },
        {
          "id": "harvest_temp",
          "l": "收菌离心温度",
          "ph": "常规常温或 4℃，待核实"
        },
        {
          "id": "rpm_unit",
          "l": "转速单位确认",
          "ph": "rpm / ×g"
        },
        {
          "id": "filter_pore",
          "l": "滤膜孔径",
          "ph": "待核实"
        },
        {
          "id": "filter_mat",
          "l": "滤膜材质",
          "ph": "待核实"
        },
        {
          "id": "filter_vol",
          "l": "实际收集体积",
          "ph": "约 8 mL，以实际为准"
        },
        {
          "id": "ox_cond",
          "l": "等待氧化的温度与时长",
          "ph": "待补录"
        }
      ]
    },
    {
      "group": "设备与耗材",
      "fields": [
        {
          "id": "autoclave_model",
          "l": "灭菌锅品牌型号",
          "ph": "待补录"
        },
        {
          "id": "autoclave_prog",
          "l": "灭菌锅程序类型",
          "ph": "待补录"
        },
        {
          "id": "autoclave_hold",
          "l": "灭菌保持时间",
          "ph": "待补录"
        },
        {
          "id": "tip_specs",
          "l": "白/黄枪头盒规格",
          "ph": "待核实"
        },
        {
          "id": "band_mat",
          "l": "耐高温皮筋材质",
          "ph": "待核实"
        }
      ]
    }
  ]
};
