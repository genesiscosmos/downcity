/** 图片下载离线响应，未知请求一律失败。 */
export async function outbound_http_fetch(url) {
  if (String(url) !== "https://fixture.invalid/result.png") throw new Error("offline download failed");
  return new Response("image-bytes", { headers: { "content-type": "image/png" } });
}
