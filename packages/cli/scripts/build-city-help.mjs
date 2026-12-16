/** 从真实 Commander 命令树生成根帮助。构建过程不解析 argv、不访问用户配置或启动宿主。 */
import { writeFileSync } from "node:fs";
import { create_city_program } from "../bin/city/index.js";
import { setCliLocale as set_cli_locale } from "../bin/shared/CliLocale.js";

for (const locale of ["en", "zh"]) {
  set_cli_locale(locale);
  for (const name of ["city", "downcity"]) {
    const program = create_city_program(name);
    program.configureOutput({ getOutHelpWidth: () => 80, getOutHasColors: () => false });
    const help = program.helpInformation();
    writeFileSync(new URL(`../bin/${name}.${locale}.help.txt`, import.meta.url), help);
  }
}
