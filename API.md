# 出入库申报系统 API 说明

前端默认请求同源 `/api`。除健康检查、物品选项、注册和登录外，接口都需要请求头：

```http
Authorization: Bearer <token>
Content-Type: application/json; charset=utf-8
```

响应均为 UTF-8 JSON；出错时返回 `{ "error": "说明" }` 和对应 HTTP 状态码。

## 公共接口

### GET /api/health

健康检查，返回 `ok`、`service`、`time`。

### GET /api/options

返回危险品档案列表 `goods`，每项包含 `name`、`unit`、`category`、`grade`。

### POST /api/auth/register

注册或激活企业用户。

```json
{
  "phone": "13800000000",
  "password": "至少6位",
  "companyName": "华东化工有限公司",
  "contactName": "王经理",
  "appointmentNo": ""
}
```

`appointmentNo` 仅旧版无密码账号首次激活时填写。成功返回 `token`、`tokenType`、`expiresInDays`、`user`。

### POST /api/auth/login

```json
{ "phone": "13800000000", "password": "至少6位" }
```

成功返回 `token`、`tokenType`、`expiresInDays`、`user`。

### POST /api/auth/wechat

微信登录，请求体 `{ "code": "wx.login 获取的 code" }`。需要后端配置 AppID / AppSecret。

## 需要登录的接口

### GET /api/appointments

返回当前用户的申报列表 `appointments`。

### POST /api/appointments

提交入库或出库申报，成功返回 201 与 `appointmentNo`。

```json
{
  "direction": "入库",
  "goodsName": "无水乙醇",
  "partnerName": "华东化工有限公司",
  "quantity": 12,
  "unit": "桶",
  "expectedAt": "2026-12-28 09:00",
  "vehiclePlate": "苏A·12345",
  "driverName": "王师傅",
  "driverPhone": "13900000000",
  "permitNo": "LIC-2026-001",
  "remark": "预计上午到厂",
  "attachments": [
    {
      "fileName": "危险化学品经营许可证.jpg",
      "contentType": "image/jpeg",
      "fileSize": 2048,
      "contentBase64": "文件内容的 Base64"
    }
  ]
}
```

`direction` 为「入库」或「出库」，至少需要 1 份附件。

### GET /api/appointments/{appointmentNo}

返回当前用户指定申报的详情 `appointment`。

### POST /api/appointments/{appointmentNo}/cancel

取消当前用户「待审核」状态的申报。成功返回 `{ "ok": true, "status": "已取消" }`。

## 说明

- 本目录只包含申报前端；后端实现不属于本前端静态包。
- 正式部署请配置 HTTPS、真实用户认证，并妥善保管数据库和服务端密钥。
