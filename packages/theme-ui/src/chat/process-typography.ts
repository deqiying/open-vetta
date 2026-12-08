/**
 * 执行过程（阶段组、工具行、思考）的文字层级，过程相关视图统一从这里取，不各写一份。
 *
 * 字号统一取执行过程基准字号 12px：它在 `data-font-scope="process"` 下随「执行过程字号」设置缩放，
 * 设置里选多大，过程文字就是多大。层级只靠颜色深浅区分，不再用 11px 这类更小的字号或
 * /40、/55 这种很低的透明度——深色背景上那些文字对比度不到 3:1，看不清。
 *
 * 深色主题下对 --background 的对比度：emphasis ≈ 9:1，primary ≈ 5.7:1，secondary ≈ 4.1:1（最浅也不低于 4:1）。
 * 对话正文用 --foreground（≈ 13.7:1）且默认 14px，过程整体仍比正文低一档，不抢正文的视线。
 * 图标、箭头、竖线是装饰，不承载文字信息，可以更淡。
 */
export const PROCESS_TEXT_SIZE = "text-[12px]";

export const PROCESS_TEXT_TONE = {
	/** 行内动作名（执行命令、搜索）这类需要先被扫到的词。 */
	emphasis: "text-foreground/80",
	/** 阶段标题、工具行说明、思考标题与正文：过程的主要可读内容。 */
	primary: "text-muted-foreground",
	/** 命令/参数预览、思考摘要、耗时与计数等补充信息。 */
	secondary: "text-muted-foreground/80",
} as const;

/** 状态与类型图标。 */
export const PROCESS_ICON_TONE = "text-muted-foreground/60";
/** 展开箭头。 */
export const PROCESS_CHEVRON_TONE = "text-muted-foreground/50";
