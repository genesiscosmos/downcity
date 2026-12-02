/** 独立邮件图标入口，与file的文档语义分开。 */
import { mail_definition } from "../../definitions/mail";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const MailIcon = create_icon<IconProps>(mail_definition);
