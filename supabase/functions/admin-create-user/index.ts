const allowedOrigins = new Set([
  "https://nguyenthnhan1010.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000"
]);

function corsHeaders(origin: string) {
  return {
    ...(allowedOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
}

function jsonResponse(request: Request, body: Record<string, unknown>, status = 200) {
  const origin = request.headers.get("origin") || "";
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json"
    }
  });
}

async function responseJson(response: Response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorText(data: Record<string, unknown> | null, fallback: string) {
  return String(data?.msg || data?.message || data?.error_description || data?.error || fallback);
}

async function deleteAuthUser(supabaseUrl: string, serviceKey: string, userId: string) {
  return fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`
    }
  });
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";
  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse(request, { error: "Origin không được phép." }, 403);
  }
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders(origin) });
  }
  if (request.method !== "POST") {
    return jsonResponse(request, { error: "Phương thức không được hỗ trợ." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    console.error("Supabase function environment is incomplete.");
    return jsonResponse(request, { error: "Chức năng tạo tài khoản chưa được cấu hình đầy đủ." }, 500);
  }

  const authorization = request.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) {
    return jsonResponse(request, { error: "Vui lòng đăng nhập bằng tài khoản quản trị." }, 401);
  }

  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization }
    });
    if (!authResponse.ok) {
      return jsonResponse(request, { error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." }, 401);
    }
    const authUser = await responseJson(authResponse);
    if (!authUser?.id) {
      return jsonResponse(request, { error: "Không xác định được người dùng đang đăng nhập." }, 401);
    }

    const profileQuery = new URLSearchParams({
      select: "role,is_active,must_change_password",
      id: `eq.${authUser.id}`,
      limit: "1"
    });
    const profileResponse = await fetch(`${supabaseUrl}/rest/v1/profiles?${profileQuery}`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });
    if (!profileResponse.ok) {
      console.error("Unable to verify administrator profile.");
      return jsonResponse(request, { error: "Không thể xác minh quyền quản trị." }, 500);
    }
    const profiles = await responseJson(profileResponse);
    if (!Array.isArray(profiles) || profiles[0]?.role !== "admin" || profiles[0]?.is_active !== true || profiles[0]?.must_change_password !== false) {
      return jsonResponse(request, { error: "Chỉ quản trị viên đang hoạt động mới được tạo tài khoản." }, 403);
    }

    let payload: Record<string, unknown>;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(request, { error: "Nội dung yêu cầu không hợp lệ." }, 400);
    }
    const fullName = typeof payload.fullName === "string" ? payload.fullName.trim() : "";
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    const role = typeof payload.role === "string" ? payload.role : "";
    if (!fullName || fullName.length > 120) {
      return jsonResponse(request, { error: "Họ tên phải có từ 1 đến 120 ký tự." }, 400);
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse(request, { error: "Email không hợp lệ." }, 400);
    }
    if (password.length < 12 || password.length > 128) {
      return jsonResponse(request, { error: "Mật khẩu tạm phải có từ 12 đến 128 ký tự." }, 400);
    }
    if (!["admin", "dispatcher", "member"].includes(role)) {
      return jsonResponse(request, { error: "Vai trò không hợp lệ." }, 400);
    }

    const createResponse = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, must_change_password: true }
      })
    });
    const createdData = await responseJson(createResponse);
    if (!createResponse.ok) {
      return jsonResponse(request, { error: errorText(createdData, "Supabase không thể tạo tài khoản.") }, createResponse.status);
    }
    const createdUser = createdData?.user || createdData;
    if (typeof createdUser?.id !== "string") {
      console.error("Auth Admin API created a user without returning an id.");
      return jsonResponse(request, { error: "Không nhận được mã tài khoản vừa tạo. Hãy kiểm tra danh sách người dùng trước khi thử lại." }, 502);
    }

    const profileUpdate = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(createdUser.id)}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify({ role, must_change_password: true })
    });
    const updatedProfiles = await responseJson(profileUpdate);
    if (!profileUpdate.ok || !Array.isArray(updatedProfiles) || updatedProfiles.length === 0) {
      const cleanupResponse = await deleteAuthUser(supabaseUrl, serviceKey, createdUser.id);
      if (!cleanupResponse.ok) {
        console.error("Profile update failed and new Auth user cleanup failed.");
        return jsonResponse(request, { error: "Tài khoản đã được tạo nhưng hồ sơ chưa thể cập nhật. Hãy kiểm tra mục Tài khoản trước khi thử lại." }, 500);
      }
      console.error("Profile update failed; newly created Auth user was removed.");
      return jsonResponse(request, { error: "Không thể tạo hồ sơ người dùng. Kiểm tra trigger hồ sơ trong database/schema.sql rồi thử lại." }, 500);
    }

    return jsonResponse(request, {
      id: createdUser.id,
      email,
      full_name: fullName,
      role,
      is_active: false
    }, 201);
  } catch (error) {
    console.error("admin-create-user request failed:", error instanceof Error ? error.message : "unknown error");
    return jsonResponse(request, { error: "Có lỗi khi tạo tài khoản. Vui lòng thử lại sau." }, 500);
  }
});
