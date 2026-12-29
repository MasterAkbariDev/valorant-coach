use image::{imageops::FilterType, GenericImageView, Rgb, RgbImage};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

const REF_W: f32 = 2560.0;
const REF_H: f32 = 1440.0;
const KF_X0: f32 = 0.72;
const KF_X1: f32 = 0.996;
const TPL_W: u32 = 64;
const TPL_H: u32 = 32;
const MATCH_THRESHOLD: f32 = 0.48;
const OCCLUDED_THRESHOLD: f32 = 0.40;
const MIN_MARGIN: f32 = 0.035;

#[derive(Deserialize)]
struct Manifest {
    agents: Vec<ManifestAgent>,
}

#[derive(Deserialize)]
struct ManifestAgent {
    slug: String,
    file: String,
}

#[derive(Deserialize)]
struct JsonInput {
    image_path: String,
}

#[derive(Serialize)]
struct EntryResult {
    entry_bbox: [u32; 4],
    killer_agent: String,
    killer_confidence: f32,
    victim_agent: String,
    victim_confidence: f32,
    yellow_right_indicator: bool,
    yellow_left_indicator: bool,
    is_my_death: Option<bool>,
    is_my_kill: Option<bool>,
    readable: bool,
    occluded: bool,
    confidence: f32,
}

#[derive(Serialize)]
struct FrameResult {
    image_path: String,
    detected: bool,
    width: u32,
    height: u32,
    latency_ms: f64,
    entries: Vec<EntryResult>,
}

struct Template {
    slug: String,
    normal: Vec<f32>, // BGR/RGB flattened [TPL_W * TPL_H * 3]
    normal_mask: Vec<bool>,
    normal_mean: [f32; 3],
    normal_norm: f32,
    flipped: Vec<f32>,
    flipped_mask: Vec<bool>,
    flipped_mean: [f32; 3],
    flipped_norm: f32,
}

fn prepare_template(data: &[f32], mask: &[bool]) -> ([f32; 3], f32) {
    let mut sum = [0.0f32; 3];
    let mut count = 0.0f32;
    for (i, &m) in mask.iter().enumerate() {
        if m {
            sum[0] += data[i * 3];
            sum[1] += data[i * 3 + 1];
            sum[2] += data[i * 3 + 2];
            count += 1.0;
        }
    }
    if count == 0.0 {
        return ([0.0; 3], 1.0);
    }
    let mean = [sum[0] / count, sum[1] / count, sum[2] / count];
    let mut norm_sq = 0.0f32;
    for (i, &m) in mask.iter().enumerate() {
        if m {
            let dr = data[i * 3] - mean[0];
            let dg = data[i * 3 + 1] - mean[1];
            let db = data[i * 3 + 2] - mean[2];
            norm_sq += dr * dr + dg * dg + db * db;
        }
    }
    (mean, norm_sq.sqrt().max(1e-6))
}

fn load_templates(dir: &Path) -> Result<Vec<Template>, String> {
    let manifest_path = dir.join("manifest.json");
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed reading {}: {e}", manifest_path.display()))?;
    let manifest: Manifest =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid manifest.json: {e}"))?;

    let mut out = Vec::with_capacity(manifest.agents.len());
    for agent in manifest.agents {
        let p = dir.join(&agent.file);
        let img = image::open(&p).map_err(|e| format!("Failed opening {}: {e}", p.display()))?;
        let rgba = img.to_rgba8();
        let resized = image::imageops::resize(&rgba, TPL_W, TPL_H, FilterType::Triangle);

        let total = (TPL_W * TPL_H) as usize;
        let mut normal = vec![0.0f32; total * 3];
        let mut normal_mask = vec![false; total];
        let mut flipped = vec![0.0f32; total * 3];
        let mut flipped_mask = vec![false; total];

        for y in 0..TPL_H {
            for x in 0..TPL_W {
                let px = resized.get_pixel(x, y);
                let a = px[3] as f32 / 255.0;
                let r = px[0] as f32 * a + 90.0 * (1.0 - a);
                let g = px[1] as f32 * a + 90.0 * (1.0 - a);
                let b = px[2] as f32 * a + 90.0 * (1.0 - a);
                let m = a > 0.35;

                let idx = (y * TPL_W + x) as usize;
                normal[idx * 3] = r;
                normal[idx * 3 + 1] = g;
                normal[idx * 3 + 2] = b;
                normal_mask[idx] = m;

                let fx = TPL_W - 1 - x;
                let fidx = (y * TPL_W + fx) as usize;
                flipped[fidx * 3] = r;
                flipped[fidx * 3 + 1] = g;
                flipped[fidx * 3 + 2] = b;
                flipped_mask[fidx] = m;
            }
        }

        let (normal_mean, normal_norm) = prepare_template(&normal, &normal_mask);
        let (flipped_mean, flipped_norm) = prepare_template(&flipped, &flipped_mask);

        out.push(Template {
            slug: agent.slug,
            normal,
            normal_mask,
            normal_mean,
            normal_norm,
            flipped,
            flipped_mask,
            flipped_mean,
            flipped_norm,
        });
    }
    Ok(out)
}

#[inline]
fn rgb_to_hsv(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let rf = r as f32 / 255.0;
    let gf = g as f32 / 255.0;
    let bf = b as f32 / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let delta = max - min;
    let h = if delta < 1e-6 {
        0.0
    } else if (max - rf).abs() < 1e-6 {
        60.0 * (((gf - bf) / delta).rem_euclid(6.0))
    } else if (max - gf).abs() < 1e-6 {
        60.0 * (((bf - rf) / delta) + 2.0)
    } else {
        60.0 * (((rf - gf) / delta) + 4.0)
    };
    let s = if max < 1e-6 { 0.0 } else { delta / max };
    (h, s, max)
}

fn yellow_ratio(img: &RgbImage, x0: u32, y0: u32, x1: u32, y1: u32) -> f32 {
    if x1 <= x0 || y1 <= y0 {
        return 0.0;
    }
    let mut hits = 0u32;
    let mut total = 0u32;
    for y in y0..y1 {
        for x in x0..x1 {
            let p = img.get_pixel(x, y);
            let (h, s, v) = rgb_to_hsv(p[0], p[1], p[2]);
            // Golden-yellow highlight (~40..76 deg in 0..360 HSV)
            if (40.0..=76.0).contains(&h) && s >= 0.29 && v >= 0.68 {
                hits += 1;
            }
            total += 1;
        }
    }
    if total == 0 {
        0.0
    } else {
        hits as f32 / total as f32
    }
}

fn detect_entry_rows(img: &RgbImage) -> Vec<[u32; 4]> {
    let (w, h) = img.dimensions();
    let sx = w as f32 / REF_W;

    let rx0 = (w as f32 * KF_X0).round() as u32;
    let rx1 = ((w as f32 * KF_X1).round() as u32).min(w);

    // Exact Valorant kill-feed fixed vertical slots (measured at 2560x1440):
    // Slot 0: y=127..172 (h=45, stride=52)
    let y_start_norm = 127.0 / REF_H;
    let row_h_norm = 45.0 / REF_H;
    let stride_norm = 52.0 / REF_H;

    let strip_x0 = (w as f32 * 0.88).round() as u32;
    let strip_x1 = ((w as f32 * 0.992).round() as u32).min(w);
    if strip_x1 <= strip_x0 {
        return vec![];
    }

    let luma = |p: &Rgb<u8>| -> f32 {
        0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32
    };

    let row_mean_abs_diff = |ya: u32, yb: u32| -> f32 {
        let mut sum = 0.0f32;
        let cnt = (strip_x1 - strip_x0) as f32;
        for x in strip_x0..strip_x1 {
            sum += (luma(img.get_pixel(x, ya)) - luma(img.get_pixel(x, yb))).abs();
        }
        sum / cnt.max(1.0)
    };

    let slot_score = |y0: u32, y1: u32, slot_idx: i32| -> (bool, f32) {
        if y1 >= h || y1.saturating_sub(y0) < 14 {
            return (false, 0.0);
        }
        let mut active_px = 0u32;
        let mut total_px = 0u32;
        for y in y0..y1 {
            for x in strip_x0..strip_x1 {
                let p = img.get_pixel(x, y);
                let (_, s, v) = rgb_to_hsv(p[0], p[1], p[2]);
                if s > 0.157 && v > 0.266 {
                    active_px += 1;
                }
                total_px += 1;
            }
        }
        let fill_density = if total_px > 0 { active_px as f32 / total_px as f32 } else { 0.0 };
        let top_grad = row_mean_abs_diff(y0, y0.saturating_sub(2));
        let bot_grad = row_mean_abs_diff(y1.saturating_sub(1), (y1 + 1).min(h - 1));
        let min_fill = if slot_idx <= 1 { 0.34 } else { 0.44 };
        let min_jump = if slot_idx <= 1 { 12.0 } else { 15.0 };
        let jump = top_grad.max(bot_grad);
        (fill_density > min_fill && jump > min_jump, fill_density * jump)
    };

    let mut y_base = (y_start_norm * h as f32).round() as i32;
    let row_h_px = ((row_h_norm * h as f32).round() as u32).max(14);
    let stride_px = ((stride_norm * h as f32).round() as i32).max(16);

    // Auto-snap vertically for slightly cropped screenshots (e.g. 2557x1421)
    if !slot_score(y_base.max(0) as u32, (y_base.max(0) as u32 + row_h_px).min(h), 0).0 {
        let mut best_dy = 0i32;
        let mut best_sc = 0.0f32;
        for dy in [-18, -14, -10, -6, -3, 3, 6, 10] {
            let cy0 = y_base + dy;
            if cy0 < 0 {
                continue;
            }
            let (ok, sc) = slot_score(cy0 as u32, (cy0 as u32 + row_h_px).min(h), 0);
            if ok && sc > best_sc {
                best_sc = sc;
                best_dy = dy;
            }
        }
        y_base += best_dy;
    }

    let mut entries = Vec::new();
    for slot in 0..5 {
        let y0_i = y_base + slot * stride_px;
        if y0_i < 0 {
            break;
        }
        let y0 = y0_i as u32;
        let y1 = y0 + row_h_px;
        if !slot_score(y0, y1, slot).0 {
            break;
        }

        let bh = (y1 - y0) as f32;
        let mut x_right = 0u32;
        let mut found_right = false;
        for x in (rx0..rx1).rev() {
            let mut active = 0u32;
            for y in y0..y1 {
                let p = img.get_pixel(x, y);
                let (_, s, v) = rgb_to_hsv(p[0], p[1], p[2]);
                if s > 0.176 && v > 0.255 {
                    active += 1;
                }
            }
            if active as f32 / bh > 0.35 {
                x_right = x;
                found_right = true;
                break;
            }
        }
        if !found_right || x_right < (w as f32 * 0.94).round() as u32 {
            break;
        }

        let mut x_left = x_right;
        let mut gap = 0u32;
        let max_gap_x = ((18.0 * sx).round() as u32).max(10);
        let inner_min_x = x_right.saturating_sub((390.0 * sx).round() as u32);
        let inner_gap_x = ((95.0 * sx).round() as u32).max(24);
        for x in (rx0..=x_right).rev() {
            let mut active = 0u32;
            for y in y0..y1 {
                let p = img.get_pixel(x, y);
                let (_, s, v) = rgb_to_hsv(p[0], p[1], p[2]);
                if s > 0.176 && v > 0.255 {
                    active += 1;
                }
            }
            if active as f32 / bh > 0.35 {
                x_left = x;
                gap = 0;
            } else {
                gap += 1;
                let allowed = if x < inner_min_x { max_gap_x } else { inner_gap_x };
                if gap > allowed {
                    break;
                }
            }
        }

        let min_w = ((240.0 * sx).round() as u32).max(80);
        if x_right.saturating_sub(x_left) >= min_w {
            entries.push([x_left, y0, x_right - x_left, y1 - y0]);
        }
    }
    entries
}

fn zncc_slide(
    scaled: &RgbImage,
    tpl_data: &[f32],
    tpl_mask: &[bool],
    tpl_mean: [f32; 3],
    tpl_norm: f32,
) -> f32 {
    let sw = scaled.width();
    if sw < TPL_W {
        return -1.0;
    }
    let max_ox = sw - TPL_W;
    let eval_at = |ox: u32| -> f32 {
        let mut sum = [0.0f32; 3];
        let mut count = 0.0f32;
        for y in 0..TPL_H {
            for x in 0..TPL_W {
                let idx = (y * TPL_W + x) as usize;
                if tpl_mask[idx] {
                    let Rgb([r, g, b]) = *scaled.get_pixel(ox + x, y);
                    sum[0] += r as f32;
                    sum[1] += g as f32;
                    sum[2] += b as f32;
                    count += 1.0;
                }
            }
        }
        if count == 0.0 {
            return -1.0;
        }
        let mean = [sum[0] / count, sum[1] / count, sum[2] / count];
        let mut num = 0.0f32;
        let mut den_sq = 0.0f32;
        for y in 0..TPL_H {
            for x in 0..TPL_W {
                let idx = (y * TPL_W + x) as usize;
                if tpl_mask[idx] {
                    let Rgb([r, g, b]) = *scaled.get_pixel(ox + x, y);
                    let ir = r as f32 - mean[0];
                    let ig = g as f32 - mean[1];
                    let ib = b as f32 - mean[2];
                    let tr = tpl_data[idx * 3] - tpl_mean[0];
                    let tg = tpl_data[idx * 3 + 1] - tpl_mean[1];
                    let tb = tpl_data[idx * 3 + 2] - tpl_mean[2];
                    num += ir * tr + ig * tg + ib * tb;
                    den_sq += ir * ir + ig * ig + ib * ib;
                }
            }
        }
        let score = num / (den_sq.sqrt().max(1e-6) * tpl_norm);
        if score.is_finite() { score } else { -1.0 }
    };

    // Coarse step=2 search, then fine step=1 refinement around best hit
    let step = if max_ox > 24 { 2 } else { 1 };
    let mut best = -1.0f32;
    let mut best_ox = 0u32;
    for ox in (0..=max_ox).step_by(step) {
        let score = eval_at(ox);
        if score > best {
            best = score;
            best_ox = ox;
        }
    }
    if step == 2 {
        for cand in [best_ox.saturating_sub(1), (best_ox + 1).min(max_ox)] {
            let score = eval_at(cand);
            if score > best {
                best = score;
            }
        }
    }
    best
}

fn match_window(
    img: &RgbImage,
    x0: u32,
    y0: u32,
    x1: u32,
    y1: u32,
    templates: &[Template],
    is_victim: bool,
) -> (String, f32) {
    let ww = x1.saturating_sub(x0);
    let wh = y1.saturating_sub(y0);
    if ww < 24 || wh < 12 {
        return ("unknown".to_string(), 0.0);
    }

    let sub = image::imageops::crop_imm(img, x0, y0, ww, wh).to_image();
    let scale = TPL_H as f32 / wh as f32;
    let scaled_w = ((ww as f32 * scale).round() as u32).max(TPL_W);
    let scaled = image::imageops::resize(&sub, scaled_w, TPL_H, FilterType::Triangle);

    let mut scores: Vec<(f32, &str)> = templates
        .iter()
        .map(|tpl| {
            let score = if is_victim {
                zncc_slide(
                    &scaled,
                    &tpl.flipped,
                    &tpl.flipped_mask,
                    tpl.flipped_mean,
                    tpl.flipped_norm,
                )
            } else {
                zncc_slide(
                    &scaled,
                    &tpl.normal,
                    &tpl.normal_mask,
                    tpl.normal_mean,
                    tpl.normal_norm,
                )
            };
            (score, tpl.slug.as_str())
        })
        .collect();

    scores.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (best, slug) = scores[0];
    let second = scores.get(1).map(|s| s.0).unwrap_or(0.0);
    let margin = best - second;

    if best < MATCH_THRESHOLD || margin < MIN_MARGIN {
        ("unknown".to_string(), best.max(0.0))
    } else {
        (slug.to_string(), best)
    }
}

fn analyze_image(path: &Path, templates: &[Template], pov_mode: bool) -> Result<FrameResult, String> {
    let t0 = Instant::now();
    let dyn_img = image::open(path).map_err(|e| format!("Failed opening {}: {e}", path.display()))?;
    let (w, h) = dyn_img.dimensions();
    let rgb = dyn_img.to_rgb8();
    let rows = detect_entry_rows(&rgb);

    let mut entries = Vec::with_capacity(rows.len());
    for [x0, y0, bw, bh] in rows {
        let x1 = (x0 + bw).min(w);
        let y1 = (y0 + bh).min(h);
        let pw = (bh as f32 * 2.0).round() as u32;

        let vx0 = x1.saturating_sub((pw as f32 * 1.35).round() as u32).max(x0);
        let (victim_agent, v_score) = match_window(&rgb, vx0, y0, x1, y1, templates, true);

        // Wide killer search window (matches Python v0.3.0 — handles variable names/assists!)
        let min_kx0 = (w as f32 * KF_X0).round() as u32;
        let mut kx0 = x0.saturating_sub((pw as f32 * 0.45).round() as u32).max(min_kx0);
        let mut kx1 = x1.saturating_sub((pw as f32 * 1.65).round() as u32).min(vx0);
        if kx1.saturating_sub(kx0) < pw {
            kx0 = x0;
            kx1 = (x0 + (pw as f32 * 1.6).round() as u32).min(x1);
        }
        let (killer_agent, k_score) = match_window(&rgb, kx0, y0, kx1, y1, templates, false);

        let edge_w = pw.max((bw as f32 * 0.25).round() as u32);
        let arrow_pad = ((10.0 * (w as f32 / REF_W)).round() as u32).max(4);
        let left_y = yellow_ratio(&rgb, x0.saturating_sub(arrow_pad), y0, (x0 + edge_w).min(x1), y1);
        let right_y = yellow_ratio(&rgb, x1.saturating_sub(edge_w).max(x0), y0, (x1 + arrow_pad).min(w), y1);

        let yellow_right = right_y > 0.042 && right_y > left_y * 1.4;
        let yellow_left = left_y > 0.042 && left_y > right_y * 1.4;
        let occluded = k_score < OCCLUDED_THRESHOLD || v_score < OCCLUDED_THRESHOLD;
        let confidence = (((k_score + v_score) * 0.5) * 10000.0).round() / 10000.0;

        entries.push(EntryResult {
            entry_bbox: [x0, y0, bw, bh],
            killer_agent,
            killer_confidence: (k_score * 10000.0).round() / 10000.0,
            victim_agent,
            victim_confidence: (v_score * 10000.0).round() / 10000.0,
            yellow_right_indicator: yellow_right,
            yellow_left_indicator: yellow_left,
            is_my_death: if pov_mode { Some(yellow_right) } else { None },
            is_my_kill: if pov_mode { Some(yellow_left) } else { None },
            readable: !occluded,
            occluded,
            confidence,
        });
    }

    // Prioritize death entries first (primary objective)
    entries.sort_by_key(|e| (!e.yellow_right_indicator, e.entry_bbox[1]));

    Ok(FrameResult {
        image_path: path.display().to_string(),
        detected: !entries.is_empty(),
        width: w,
        height: h,
        latency_ms: (t0.elapsed().as_secs_f64() * 100000.0).round() / 100.0,
        entries,
    })
}

fn extract_frame_ffmpeg(video: &str, timestamp_sec: f64, output: &str) -> Result<(), String> {
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-ss",
            &format!("{timestamp_sec:.3}"),
            "-i",
            video,
            "-frames:v",
            "1",
            output,
        ])
        .status()
        .map_err(|e| format!("Failed spawning ffmpeg: {e}"))?;
    if !status.success() {
        return Err(format!("ffmpeg exited with status {status}"));
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut templates_dir = PathBuf::from("../templates");
    let mut single_image: Option<PathBuf> = None;
    let mut json_input: Option<String> = None;
    let mut bench_dir: Option<PathBuf> = None;
    let mut extract_video: Option<String> = None;
    let mut extract_ts: f64 = 0.0;
    let mut extract_out: Option<String> = None;
    let mut pov_mode = true;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--no-pov" => {
                pov_mode = false;
            }
            "--templates" if i + 1 < args.len() => {
                templates_dir = PathBuf::from(&args[i + 1]);
                i += 1;
            }
            "--image" if i + 1 < args.len() => {
                single_image = Some(PathBuf::from(&args[i + 1]));
                i += 1;
            }
            "--json" if i + 1 < args.len() => {
                json_input = Some(args[i + 1].clone());
                i += 1;
            }
            "--bench" if i + 1 < args.len() => {
                bench_dir = Some(PathBuf::from(&args[i + 1]));
                i += 1;
            }
            "--extract-frame" if i + 3 < args.len() => {
                extract_video = Some(args[i + 1].clone());
                extract_ts = args[i + 2].parse().unwrap_or(0.0);
                extract_out = Some(args[i + 3].clone());
                i += 3;
            }
            _ => {}
        }
        i += 1;
    }

    if let (Some(video), Some(out)) = (extract_video, extract_out) {
        if let Err(e) = extract_frame_ffmpeg(&video, extract_ts, &out) {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
        println!("{}", serde_json::json!({ "ok": true, "output": out }));
        return;
    }

    let templates = match load_templates(&templates_dir) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
    };

    if let Some(raw) = json_input {
        let parsed: JsonInput = serde_json::from_str(&raw).expect("Invalid --json payload");
        single_image = Some(PathBuf::from(parsed.image_path));
    }

    if let Some(img_path) = single_image {
        match analyze_image(&img_path, &templates, pov_mode) {
            Ok(res) => println!("{}", serde_json::to_string_pretty(&res).unwrap()),
            Err(e) => {
                eprintln!("error: {e}");
                std::process::exit(1);
            }
        }
        return;
    }

    if let Some(dir) = bench_dir {
        let mut files: Vec<PathBuf> = fs::read_dir(&dir)
            .expect("Failed reading --bench directory")
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|p| {
                matches!(
                    p.extension().and_then(|e| e.to_str()).map(|s| s.to_lowercase()).as_deref(),
                    Some("png" | "jpg" | "jpeg" | "webp")
                )
            })
            .collect();
        files.sort();

        let wall_start = Instant::now();
        let results: Vec<FrameResult> = files
            .par_iter()
            .filter_map(|p| analyze_image(p, &templates, pov_mode).ok())
            .collect();
        let wall_ms = wall_start.elapsed().as_secs_f64() * 1000.0;

        let mut latencies: Vec<f64> = results.iter().map(|r| r.latency_ms).collect();
        latencies.sort_by(|a, b| a.total_cmp(b));
        let avg_ms = if latencies.is_empty() {
            0.0
        } else {
            latencies.iter().sum::<f64>() / latencies.len() as f64
        };
        let p95_ms = if latencies.is_empty() {
            0.0
        } else {
            latencies[((latencies.len() - 1) as f64 * 0.95).round() as usize]
        };

        let detected = results.iter().filter(|r| r.detected).count();
        let total_entries: usize = results.iter().map(|r| r.entries.len()).sum();
        let my_deaths: usize = results
            .iter()
            .flat_map(|r| r.entries.iter())
            .filter(|e| e.yellow_right_indicator)
            .count();
        let known_portraits: usize = results
            .iter()
            .flat_map(|r| r.entries.iter())
            .map(|e| {
                usize::from(e.killer_agent != "unknown") + usize::from(e.victim_agent != "unknown")
            })
            .sum();

        let summary = serde_json::json!({
            "images": results.len(),
            "detected_images": detected,
            "total_entries": total_entries,
            "my_death_entries": my_deaths,
            "known_portraits": known_portraits,
            "total_portraits": total_entries * 2,
            "batch_wall_ms": (wall_ms * 100.0).round() / 100.0,
            "avg_single_ms": (avg_ms * 100.0).round() / 100.0,
            "p95_single_ms": (p95_ms * 100.0).round() / 100.0,
            "throughput_fps": if wall_ms > 0.0 { ((results.len() as f64 / (wall_ms / 1000.0)) * 100.0).round() / 100.0 } else { 0.0 },
        });
        println!("{}", serde_json::to_string_pretty(&summary).unwrap());
        return;
    }

    eprintln!(
        "Usage: tinyvision [--templates DIR] (--image PATH | --json '{{\"image_path\":\"...\"}}' | --bench DIR | --extract-frame VIDEO SEC OUT)"
    );
}
