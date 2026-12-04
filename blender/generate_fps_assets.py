import bpy
import math
import os

OUT_WEAPONS = r"C:\Users\USER\Desktop\test\sky-blasters\public\assets\models\weapons"
OUT_PROPS = r"C:\Users\USER\Desktop\test\sky-blasters\public\assets\models\props"
os.makedirs(OUT_WEAPONS, exist_ok=True)
os.makedirs(OUT_PROPS, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, metallic=0.2, roughness=0.35, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_beveled_box(name, loc, scale, mat, rot=(0, 0, 0), bevel_w=0.015, segments=2):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel_w > 0:
        mod = obj.modifiers.new(name="Bevel", type='BEVEL')
        mod.width = bevel_w
        mod.segments = segments
        mod.limit_method = 'ANGLE'
        bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def add_cylinder(name, loc, radius, depth, mat, rot=(0, 0, 0), verts=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def add_torus(name, loc, major_r, minor_r, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=32,
        minor_segments=12,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def add_cyber_glove(grip_loc, accent_color):
    """Add a sleek futuristic cyber-gloved hand & forearm gripping the blaster."""
    m_suit = make_mat("GloveSuit", (0.12, 0.16, 0.25), metallic=0.35, roughness=0.4)
    m_armor = make_mat("GloveArmor", (0.86, 0.90, 0.96), metallic=0.25, roughness=0.25)
    m_glow = make_mat("GloveGlow", accent_color, metallic=0.0, roughness=0.1, emission=accent_color, emission_strength=3.6)

    gx, gy, gz = grip_loc
    # Palm wrapped around pistol grip
    add_beveled_box("HandPalm", (gx + 0.012, gy - 0.01, gz - 0.01), (0.088, 0.095, 0.095), m_suit, bevel_w=0.018)
    # Knuckle armor plate
    add_beveled_box("KnucklePlate", (gx + 0.052, gy + 0.015, gz + 0.01), (0.022, 0.068, 0.068), m_armor, bevel_w=0.006)
    # Wrist cuff + glowing ring
    add_cylinder("WristCuff", (gx + 0.03, gy - 0.14, gz - 0.045), 0.046, 0.13, m_armor, rot=(math.radians(72), 0, math.radians(-10)), verts=18)
    add_torus("WristGlow", (gx + 0.025, gy - 0.10, gz - 0.03), 0.047, 0.008, m_glow, rot=(math.radians(72), 0, math.radians(-10)))
    # Lower forearm extending toward camera
    add_cylinder("Forearm", (gx + 0.055, gy - 0.29, gz - 0.095), 0.054, 0.24, m_suit, rot=(math.radians(72), 0, math.radians(-12)), verts=18)


def export_glb(filepath):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        use_selection=True,
        export_materials='EXPORT',
        export_yup=True,
    )
    print(f"Exported: {filepath}")


def build_pulse_blaster():
    clear_scene()
    m_white = make_mat("ArmorWhite", (0.92, 0.95, 0.99), metallic=0.18, roughness=0.22)
    m_dark = make_mat("GunMetal", (0.12, 0.15, 0.22), metallic=0.78, roughness=0.28)
    m_accent = make_mat("BlueTrim", (0.08, 0.50, 0.98), metallic=0.40, roughness=0.20)
    m_glow = make_mat("CyanCore", (0.05, 0.94, 1.0), metallic=0.0, roughness=0.08, emission=(0.05, 0.94, 1.0), emission_strength=4.8)
    m_lens = make_mat("HoloLens", (0.2, 1.0, 0.85), metallic=0.1, roughness=0.06, emission=(0.15, 0.95, 0.85), emission_strength=2.6)

    add_beveled_box("Receiver", (0, 0.05, 0.0), (0.095, 0.44, 0.11), m_white, bevel_w=0.012)
    add_beveled_box("Chassis", (0, 0.06, -0.045), (0.078, 0.40, 0.055), m_dark, bevel_w=0.008)
    add_beveled_box("SideL", (-0.052, 0.07, 0.01), (0.018, 0.28, 0.06), m_accent, bevel_w=0.005)
    add_beveled_box("SideR", (0.052, 0.07, 0.01), (0.018, 0.28, 0.06), m_accent, bevel_w=0.005)
    add_beveled_box("GlowL", (-0.056, 0.09, 0.01), (0.012, 0.22, 0.018), m_glow, bevel_w=0.003)
    add_beveled_box("GlowR", (0.056, 0.09, 0.01), (0.012, 0.22, 0.018), m_glow, bevel_w=0.003)
    # Rear holographic status strip facing player
    add_beveled_box("RearHoloBar", (0, -0.175, 0.032), (0.058, 0.01, 0.022), m_glow, bevel_w=0.002)
    add_beveled_box("BarrelShroud", (0, 0.36, 0.008), (0.068, 0.26, 0.075), m_dark, bevel_w=0.008)
    add_cylinder("InnerBarrel", (0, 0.46, 0.01), 0.022, 0.22, m_dark, rot=(math.radians(90), 0, 0))
    add_cylinder("MuzzleGlow", (0, 0.56, 0.01), 0.026, 0.035, m_glow, rot=(math.radians(90), 0, 0))
    for i in range(4):
        add_beveled_box(f"Fin{i}", (0, 0.26 + i * 0.045, 0.05), (0.074, 0.018, 0.016), m_white, bevel_w=0.003)
    add_beveled_box("Grip", (0, -0.09, -0.12), (0.056, 0.075, 0.16), m_dark, rot=(math.radians(-18), 0, 0), bevel_w=0.01)
    add_beveled_box("MagBody", (0, 0.09, -0.125), (0.052, 0.085, 0.13), m_accent, rot=(math.radians(10), 0, 0), bevel_w=0.008)
    add_beveled_box("MagGlow", (0, 0.09, -0.14), (0.056, 0.03, 0.075), m_glow, rot=(math.radians(10), 0, 0), bevel_w=0.004)
    add_beveled_box("Stock", (0, -0.22, -0.01), (0.066, 0.18, 0.095), m_white, bevel_w=0.01)
    add_beveled_box("StockPad", (0, -0.315, -0.015), (0.068, 0.025, 0.105), m_dark, bevel_w=0.006)
    add_beveled_box("SightBase", (0, 0.02, 0.068), (0.052, 0.13, 0.024), m_dark, bevel_w=0.004)
    add_beveled_box("SightFrameL", (-0.028, 0.02, 0.102), (0.010, 0.065, 0.055), m_dark, bevel_w=0.003)
    add_beveled_box("SightFrameR", (0.028, 0.02, 0.102), (0.010, 0.065, 0.055), m_dark, bevel_w=0.003)
    add_beveled_box("SightTop", (0, 0.02, 0.128), (0.066, 0.065, 0.010), m_accent, bevel_w=0.003)
    add_beveled_box("SightDot", (0, 0.02, 0.102), (0.009, 0.009, 0.009), m_lens, bevel_w=0.001)

    add_cyber_glove((0, -0.09, -0.11), (0.05, 0.94, 1.0))
    export_glb(os.path.join(OUT_WEAPONS, "pulse_blaster.glb"))


def build_scatter_shotgun():
    clear_scene()
    m_body = make_mat("ShotgunDark", (0.16, 0.18, 0.23), metallic=0.68, roughness=0.30)
    m_orange = make_mat("SafetyOrange", (0.98, 0.42, 0.08), metallic=0.22, roughness=0.24)
    m_steel = make_mat("ChromeSteel", (0.80, 0.84, 0.90), metallic=0.86, roughness=0.18)
    m_glow = make_mat("SolarCore", (1.0, 0.45, 0.04), metallic=0.1, roughness=0.18, emission=(1.0, 0.42, 0.04), emission_strength=1.8)

    add_beveled_box("Body", (0, 0.02, 0.0), (0.13, 0.38, 0.13), m_orange, bevel_w=0.016)
    add_beveled_box("Lower", (0, 0.04, -0.055), (0.10, 0.34, 0.055), m_body, bevel_w=0.01)
    add_beveled_box("RearHoloBar", (0, -0.175, 0.03), (0.072, 0.01, 0.026), m_glow, bevel_w=0.002)
    add_cylinder("BarrelL", (-0.036, 0.34, 0.025), 0.032, 0.34, m_steel, rot=(math.radians(90), 0, 0))
    add_cylinder("BarrelR", (0.036, 0.34, 0.025), 0.032, 0.34, m_steel, rot=(math.radians(90), 0, 0))
    add_cylinder("MuzzleL", (-0.036, 0.50, 0.025), 0.036, 0.04, m_glow, rot=(math.radians(90), 0, 0))
    add_cylinder("MuzzleR", (0.036, 0.50, 0.025), 0.036, 0.04, m_glow, rot=(math.radians(90), 0, 0))
    add_beveled_box("Pump", (0, 0.29, -0.045), (0.11, 0.18, 0.068), m_body, bevel_w=0.012)
    for i in range(3):
        add_beveled_box(f"PumpRib{i}", (0, 0.23 + i * 0.055, -0.048), (0.118, 0.02, 0.062), m_orange, bevel_w=0.004)
    add_cylinder("CanL", (-0.082, 0.04, 0.005), 0.028, 0.18, m_glow, rot=(math.radians(90), 0, 0))
    add_cylinder("CanR", (0.082, 0.04, 0.005), 0.028, 0.18, m_glow, rot=(math.radians(90), 0, 0))
    add_beveled_box("Grip", (0, -0.10, -0.115), (0.064, 0.08, 0.155), m_body, rot=(math.radians(-22), 0, 0), bevel_w=0.01)
    add_beveled_box("Stock", (0, -0.23, -0.02), (0.075, 0.17, 0.10), m_body, bevel_w=0.012)
    add_beveled_box("TopRail", (0, 0.12, 0.075), (0.075, 0.24, 0.02), m_body, bevel_w=0.004)
    add_beveled_box("FrontSight", (0, 0.45, 0.068), (0.018, 0.025, 0.032), m_glow, bevel_w=0.003)

    add_cyber_glove((0, -0.10, -0.11), (1.0, 0.55, 0.08))
    export_glb(os.path.join(OUT_WEAPONS, "scatter_shotgun.glb"))


def build_rail_sniper():
    clear_scene()
    m_dark = make_mat("StealthCarbon", (0.10, 0.11, 0.16), metallic=0.65, roughness=0.26)
    m_silver = make_mat("Titanium", (0.78, 0.82, 0.90), metallic=0.84, roughness=0.20)
    m_purple = make_mat("NeonViolet", (0.58, 0.18, 0.96), metallic=0.35, roughness=0.20)
    m_glow = make_mat("RailMagenta", (1.0, 0.15, 0.82), metallic=0.0, roughness=0.08, emission=(1.0, 0.15, 0.82), emission_strength=5.4)

    add_beveled_box("Receiver", (0, 0.0, 0.0), (0.082, 0.44, 0.105), m_dark, bevel_w=0.01)
    add_beveled_box("Trim", (0, 0.02, 0.02), (0.09, 0.30, 0.042), m_purple, bevel_w=0.006)
    add_beveled_box("RailTop", (0, 0.47, 0.034), (0.044, 0.56, 0.024), m_silver, bevel_w=0.005)
    add_beveled_box("RailBot", (0, 0.47, -0.022), (0.044, 0.56, 0.024), m_silver, bevel_w=0.005)
    add_beveled_box("RailCore", (0, 0.45, 0.006), (0.022, 0.50, 0.018), m_glow, bevel_w=0.003)
    for i in range(5):
        add_beveled_box(f"Coil{i}", (0, 0.26 + i * 0.095, 0.006), (0.062, 0.018, 0.072), m_dark, bevel_w=0.004)
    add_cylinder("ScopeTube", (0, 0.06, 0.115), 0.026, 0.34, m_dark, rot=(math.radians(90), 0, 0))
    add_cylinder("ScopeFront", (0, 0.23, 0.115), 0.036, 0.06, m_silver, rot=(math.radians(90), 0, 0))
    add_cylinder("ScopeLens", (0, 0.258, 0.115), 0.030, 0.01, m_glow, rot=(math.radians(90), 0, 0))
    add_beveled_box("ScopeMount1", (0, -0.02, 0.072), (0.028, 0.03, 0.048), m_silver, bevel_w=0.003)
    add_beveled_box("ScopeMount2", (0, 0.14, 0.072), (0.028, 0.03, 0.048), m_silver, bevel_w=0.003)
    add_beveled_box("Grip", (0, -0.10, -0.11), (0.052, 0.068, 0.15), m_dark, rot=(math.radians(-16), 0, 0), bevel_w=0.008)
    add_beveled_box("Stock", (0, -0.27, -0.01), (0.058, 0.22, 0.088), m_dark, bevel_w=0.01)
    add_beveled_box("CheekRest", (0, -0.25, 0.045), (0.064, 0.12, 0.025), m_purple, bevel_w=0.006)

    add_cyber_glove((0, -0.10, -0.105), (1.0, 0.15, 0.82))
    export_glb(os.path.join(OUT_WEAPONS, "rail_sniper.glb"))


def build_bouncy_launcher():
    clear_scene()
    m_white = make_mat("LauncherWhite", (0.93, 0.96, 0.98), metallic=0.16, roughness=0.24)
    m_dark = make_mat("LauncherDark", (0.15, 0.19, 0.24), metallic=0.68, roughness=0.28)
    m_green = make_mat("ArcadeLime", (0.18, 0.86, 0.35), metallic=0.28, roughness=0.22)
    m_glow = make_mat("LimeCore", (0.45, 1.0, 0.18), metallic=0.0, roughness=0.08, emission=(0.45, 1.0, 0.18), emission_strength=5.0)

    add_beveled_box("RearBody", (0, -0.08, 0.01), (0.11, 0.22, 0.12), m_white, bevel_w=0.014)
    add_cylinder("DrumHub", (0, 0.10, -0.01), 0.088, 0.16, m_dark, rot=(math.radians(90), 0, 0))
    for i in range(6):
        ang = i * (math.pi / 3.0)
        cx = math.cos(ang) * 0.052
        cz = -0.01 + math.sin(ang) * 0.052
        add_cylinder(f"Chamber{i}", (cx, 0.10, cz), 0.022, 0.175, m_glow, rot=(math.radians(90), 0, 0), verts=16)
    add_cylinder("Barrel", (0, 0.32, 0.02), 0.055, 0.28, m_green, rot=(math.radians(90), 0, 0))
    add_torus("MuzzleRing", (0, 0.45, 0.02), 0.058, 0.014, m_glow, rot=(math.radians(90), 0, 0))
    add_beveled_box("TopBridge", (0, 0.11, 0.115), (0.052, 0.34, 0.024), m_white, bevel_w=0.006)
    add_beveled_box("BridgePostF", (0, 0.25, 0.075), (0.048, 0.04, 0.08), m_dark, bevel_w=0.005)
    add_beveled_box("BridgePostB", (0, -0.03, 0.075), (0.048, 0.04, 0.08), m_dark, bevel_w=0.005)
    add_beveled_box("Grip", (0, -0.10, -0.11), (0.062, 0.076, 0.15), m_dark, rot=(math.radians(-18), 0, 0), bevel_w=0.01)
    add_beveled_box("ForeGrip", (0, 0.28, -0.095), (0.052, 0.062, 0.12), m_dark, rot=(math.radians(12), 0, 0), bevel_w=0.008)

    add_cyber_glove((0, -0.10, -0.105), (0.45, 1.0, 0.18))
    export_glb(os.path.join(OUT_WEAPONS, "bouncy_launcher.glb"))


def build_jump_pad():
    clear_scene()
    m_base = make_mat("PadMetal", (0.14, 0.18, 0.26), metallic=0.82, roughness=0.25)
    m_trim = make_mat("PadTrim", (0.10, 0.55, 0.98), metallic=0.42, roughness=0.22)
    m_glow = make_mat("PadEnergy", (0.08, 0.96, 1.0), metallic=0.0, roughness=0.1, emission=(0.08, 0.96, 1.0), emission_strength=5.2)

    add_cylinder("BaseOct", (0, 0, 0.10), 1.35, 0.20, m_base, verts=8)
    add_cylinder("InnerPlate", (0, 0, 0.20), 1.05, 0.08, m_trim, verts=16)
    add_torus("OuterRing", (0, 0, 0.24), 1.02, 0.07, m_glow)
    add_torus("MidRing", (0, 0, 0.26), 0.62, 0.055, m_glow)
    add_cylinder("CenterCore", (0, 0, 0.25), 0.28, 0.06, m_glow, verts=24)

    export_glb(os.path.join(OUT_PROPS, "jump_pad.glb"))


def build_pickup_crate():
    clear_scene()
    m_shell = make_mat("PodWhite", (0.93, 0.96, 0.99), metallic=0.2, roughness=0.24)
    m_dark = make_mat("PodFrame", (0.16, 0.20, 0.28), metallic=0.75, roughness=0.28)
    m_glow = make_mat("PodEmerald", (0.10, 1.0, 0.52), metallic=0.0, roughness=0.1, emission=(0.10, 1.0, 0.52), emission_strength=4.6)

    add_beveled_box("CoreBox", (0, 0, 0.45), (0.72, 0.72, 0.56), m_shell, bevel_w=0.08)
    add_beveled_box("BandH", (0, 0, 0.45), (0.78, 0.78, 0.16), m_dark, bevel_w=0.03)
    add_beveled_box("CrossTop1", (0, 0, 0.74), (0.36, 0.12, 0.04), m_glow, bevel_w=0.01)
    add_beveled_box("CrossTop2", (0, 0, 0.74), (0.12, 0.36, 0.04), m_glow, bevel_w=0.01)
    add_beveled_box("CoreRing", (0, 0, 0.45), (0.80, 0.22, 0.22), m_glow, bevel_w=0.02)
    add_beveled_box("CoreRing2", (0, 0, 0.45), (0.22, 0.80, 0.22), m_glow, bevel_w=0.02)

    export_glb(os.path.join(OUT_PROPS, "pickup_crate.glb"))


def build_neon_arch():
    """Epic Arena Centerpiece: Glowing Futuristic Esports Archway."""
    clear_scene()
    m_dark = make_mat("ArchDark", (0.11, 0.14, 0.22), metallic=0.78, roughness=0.28)
    m_white = make_mat("ArchWhite", (0.88, 0.92, 0.97), metallic=0.22, roughness=0.24)
    m_cyan = make_mat("ArchCyan", (0.05, 0.94, 1.0), metallic=0.0, roughness=0.1, emission=(0.05, 0.94, 1.0), emission_strength=4.5)
    m_gold = make_mat("ArchGold", (1.0, 0.82, 0.12), metallic=0.35, roughness=0.2, emission=(1.0, 0.80, 0.12), emission_strength=3.2)

    # Twin angled pillars
    add_beveled_box("PillarL", (-3.8, 0, 2.4), (0.9, 1.1, 4.8), m_dark, rot=(0, math.radians(-8), 0), bevel_w=0.08)
    add_beveled_box("PillarR", (3.8, 0, 2.4), (0.9, 1.1, 4.8), m_dark, rot=(0, math.radians(8), 0), bevel_w=0.08)
    add_beveled_box("StripL", (-3.45, 0, 2.4), (0.18, 0.35, 4.2), m_cyan, rot=(0, math.radians(-8), 0), bevel_w=0.03)
    add_beveled_box("StripR", (3.45, 0, 2.4), (0.18, 0.35, 4.2), m_cyan, rot=(0, math.radians(8), 0), bevel_w=0.03)
    # Top span bridge + floating crown ring
    add_beveled_box("TopBridge", (0, 0, 4.85), (8.2, 1.0, 0.65), m_white, bevel_w=0.08)
    add_beveled_box("TopGlow", (0, 0, 4.85), (6.8, 1.08, 0.18), m_gold, bevel_w=0.03)
    add_torus("CrownRing", (0, 0, 6.2), 1.05, 0.12, m_cyan, rot=(math.radians(90), 0, 0))
    add_cylinder("CrownStar", (0, 0, 6.2), 0.42, 0.18, m_gold, rot=(math.radians(90), 0, 0), verts=6)

    export_glb(os.path.join(OUT_PROPS, "neon_arch.glb"))


if __name__ == "__main__":
    build_pulse_blaster()
    build_scatter_shotgun()
    build_rail_sniper()
    build_bouncy_launcher()
    build_jump_pad()
    build_pickup_crate()
    build_neon_arch()
    print("ALL 7 UPGRADED BLENDER 5.2 AAA ASSETS GENERATED!")
