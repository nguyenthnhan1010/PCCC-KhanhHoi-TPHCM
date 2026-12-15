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
    return jsonResponse(request, { error: "Chức năng đổi mật khẩu chưa được cấu hình đầy đủ." }, 500);
  }

  const authorization = request.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) {
    return jsonResponse(request, { error: "Vui lòng đăng nhập lại." }, 401);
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

    let payload: Record<string, unknown>;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(request, { error: "Nội dung yêu cầu không hợp lệ." }, 400);
    }
    const temporaryPassword = typeof payload.temporaryPassword === "string" ? payload.temporaryPassword : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    if (temporaryPassword.length < 12 || temporaryPassword.length > 128) {
      return jsonResponse(request, { error: "Mật khẩu tạm không hợp lệ." }, 400);
    }
    if (password.length < 12 || password.length > 128) {
      return jsonResponse(request, { error: "Mật khẩu mới phải có từ 12 đến 128 ký tự." }, 400);
    }
    if (temporaryPassword === password) {
      return jsonResponse(request, { error: "Mật khẩu mới phải khác mật khẩu tạm." }, 400);
    }

    const profileQuery = new URLSearchParams({
      select: "must_change_password",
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
      console.error("Unable to verify password-change profile.");
      return jsonResponse(request, { error: "Không thể xác minh trạng thái tài khoản." }, 500);
    }
    const profiles = await responseJson(profileResponse);
    if (!Array.isArray(profiles) || profiles[0]?.must_change_password !== true) {
      return jsonResponse(request, { error: "Tài khoản này không cần đổi mật khẩu tạm." }, 409);
    }

    const verifyPasswordResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ email: authUser.email, password: temporaryPassword })
    });
    const verifiedSession = await responseJson(verifyPasswordResponse);
    if (!verifyPasswordResponse.ok || verifiedSession?.user?.id !== authUser.id) {
      return jsonResponse(request, { error: "Mật khẩu tạm không chính xác." }, 401);
    }

    const updateAuthResponse = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUser.id)}`, {
      method: "PUT",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        password,
        user_metadata: { ...(authUser.user_metadata || {}), must_change_password: false }
      })
    });
    const updatedUser = await responseJson(updateAuthResponse);
    if (!updateAuthResponse.ok) {
      return jsonResponse(request, { error: errorText(updatedUser, "Supabase không thể cập nhật mật khẩu.") }, updateAuthResponse.status);
    }

    const updateProfileResponse = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(authUser.id)}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify({ must_change_password: false })
    });
    const updatedProfiles = await responseJson(updateProfileResponse);
    if (!updateProfileResponse.ok || !Array.isArray(updatedProfiles) || updatedProfiles.length === 0) {
      console.error("Password changed but the profile still requires an initial password change.");
      return jsonResponse(request, { error: "Mật khẩu đã đổi nhưng chưa thể cập nhật trạng thái hồ sơ. Hãy thử gửi mật khẩu mới lại." }, 500);
    }

    return jsonResponse(request, { success: true });
  } catch (error) {
    console.error("complete-initial-password request failed:", error instanceof Error ? error.message : "unknown error");
    return jsonResponse(request, { error: "Có lỗi khi đổi mật khẩu. Vui lòng thử lại sau." }, 500);
  }
});
