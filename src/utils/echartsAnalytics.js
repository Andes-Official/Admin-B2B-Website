import echarts from "./echartsCore";
import {
  GaugeChart,
  SankeyChart,
  HeatmapChart,
  ScatterChart,
  TreemapChart,
} from "echarts/charts";
import {
  VisualMapComponent,
  PolarComponent,
} from "echarts/components";

echarts.use([
  GaugeChart,
  SankeyChart,
  HeatmapChart,
  ScatterChart,
  TreemapChart,
  VisualMapComponent,
  PolarComponent,
]);
