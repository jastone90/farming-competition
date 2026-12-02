import { NextResponse } from "next/server";
import { login } from "@/lib/auth";

export async function POST(request: Request) {
  const { name, pin } = await request.json();
  if (!name || !pin) {
    return NextResponse.json({ error: "Name and PIN required" }, { status: 400 });
  }
  const result = await login(name, pin);
  if (!result.ok) {
    if (result.reason === "locked") {
      return NextResponse.json(
        { error: `Too many wrong PINs. Try again in ${result.retryAfterMinutes} min.` },
        { status: 429 }
      );
    }
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  return NextResponse.json({ user: result.user });
}
