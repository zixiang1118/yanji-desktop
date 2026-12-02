#!/usr/bin/env python3
"""研迹 Gaussian 结构准备。安装与使用示例（在本机工作站运行）：

    python -m pip install rdkit
    python gaussian-prepare.py molecule.sdf
    python gaussian-prepare.py molecule.mol --count 30 --out run-2

每个构象写成独立的 V2000 SDF，选择一个导回研迹。3D 输入的原坐标单独保留，
并为所需隐式氢生成坐标。补氢采用输入键级及形式电荷，请先确定质子化状态。
额外构象使用 ETKDGv3 采样，按同一分子的已收敛 MMFF94s 势能排序。
"""
import argparse
import math
from pathlib import Path
import tempfile

try:
    from rdkit import Chem, rdBase
    from rdkit.Chem import AllChem, rdMolAlign
except ImportError:
    raise SystemExit("请先在此 Python 环境运行 python -m pip install rdkit")


def read_molecule(path):
    with path.open("rb") as stream:
        records = iter(Chem.ForwardSDMolSupplier(stream, removeHs=False))
        molecule = next(records, None)
        if molecule is None or molecule.GetNumAtoms() == 0:
            raise ValueError("无法读取分子，请检查 SDF/MOL 中的价态和键级。")
        if next(records, False) is not False:
            raise ValueError("文件中含多个记录，请每次输入一个分子。")
    molecule = Chem.AddHs(molecule, addCoords=True)
    if molecule.GetNumAtoms() > 999 or molecule.GetNumBonds() > 999:
        raise ValueError("补氢后的结构超出了 V2000 的原子数或键数上限。")
    return molecule


def stereo_identity(molecule, conf_id=None):
    probe = Chem.Mol(molecule)
    if conf_id is not None:
        Chem.AssignStereochemistryFrom3D(probe, confId=conf_id, replaceExistingTags=True)
    return Chem.MolToSmiles(Chem.RemoveHs(probe), isomericSmiles=True)


def ranked_conformers(molecule, count):
    if len(Chem.GetMolFrags(molecule)) != 1 or any(atom.GetNumRadicalElectrons() for atom in molecule.GetAtoms()):
        return [], "多片段体系或自由基需另行准备构象。"
    if any(center.specified != Chem.StereoSpecified.Specified for center in Chem.FindPotentialStereo(molecule)):
        return [], "请先确定未指定的立体化学，再生成其他构象。"
    if not AllChem.MMFFHasAllMoleculeParams(molecule):
        return [], "MMFF94s 缺少该体系的力场参数。"
    original_stereo = stereo_identity(molecule)
    params = AllChem.ETKDGv3()
    params.randomSeed = 20261109
    params.enforceChirality = True
    params.pruneRmsThresh = 0.35
    conf_ids = list(AllChem.EmbedMultipleConfs(molecule, numConfs=count, params=params))
    optimizations = AllChem.MMFFOptimizeMoleculeConfs(molecule, mmffVariant="MMFF94s", maxIters=1000)
    converged = [(energy, cid) for cid, (status, energy) in zip(conf_ids, optimizations)
                 if status == 0 and math.isfinite(energy) and stereo_identity(molecule, cid) == original_stereo]
    mapping = [(atom.GetIdx(), atom.GetIdx()) for atom in molecule.GetAtoms() if atom.GetAtomicNum() > 1]
    distinct = []
    for energy, cid in sorted(converged):
        if mapping and any(rdMolAlign.GetAlignmentTransform(molecule, molecule, prbCid=cid, refCid=other,
                           atomMap=mapping)[0] < 0.35 for _, other in distinct):
            continue
        distinct.append((energy, cid))
    return distinct, "" if distinct else "没有得到立体化学一致且力场优化收敛的构象。"


def write_conformer(path, molecule, cid, name, origin, energy=None):
    record = Chem.Mol(molecule)
    for key in list(record.GetPropNames()):
        record.ClearProp(key)
    record.SetProp("_Name", name)
    record.SetProp("YANJI_GEOMETRY", origin)
    record.SetProp("YANJI_RDKIT_VERSION", rdBase.rdkitVersion)
    if energy is not None:
        record.SetProp("YANJI_MMFF94S_KCAL_MOL", f"{energy:.8f}")
    with path.open("w", encoding="utf-8", newline="\n") as stream, Chem.SDWriter(stream) as writer:
        writer.write(record, confId=cid)


def prepare(path, output, count):
    if output.exists():
        raise ValueError(f"输出目录已存在，请用 --out 指定新的目录：{output}")
    original = read_molecule(path)
    name = original.GetProp("_Name").strip() if original.HasProp("_Name") else ""
    name = name or path.stem
    generated = Chem.Mol(original)
    ranked, reason = ranked_conformers(generated, count)
    has_reference = original.GetNumConformers() > 0 and original.GetConformer().Is3D()
    if not ranked and not has_reference:
        raise ValueError(f"{reason} 请提供已准备的三维结构。")
    with tempfile.TemporaryDirectory(dir=output.parent) as staging:
        folder = Path(staging) / "structures"
        folder.mkdir()
        if has_reference:
            write_conformer(folder / "input-with-H.sdf", original, -1, f"{name} | input + H", "Input 3D + explicit H")
        for rank, (energy, cid) in enumerate(ranked, 1):
            write_conformer(folder / f"conformer-{rank:02d}.sdf", generated, cid, f"{name} | conformer {rank}",
                            "ETKDGv3 / converged MMFF94s", energy)
        folder.rename(output)
    if reason:
        print(reason)
    print(f"三维原始构象 {int(has_reference)} 个，收敛的候选构象 {len(ranked)} 个。输出目录：{output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input", type=Path, help="单分子 SDF 或 MOL 文件")
    parser.add_argument("--count", type=int, default=20, help="采样构象数（默认 20）")
    parser.add_argument("--out", type=Path, help="新建的输出目录")
    args = parser.parse_args()
    if not 1 <= args.count <= 200:
        parser.error("--count 需为 1 到 200 的整数。")
    try:
        prepare(args.input, args.out or args.input.with_name(args.input.stem + "-gaussian"), args.count)
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f"{error}\n")
