"""Write the Windows version resource for PyInstaller (--version-file).

Usage: python tools/version_file.py 0.1.0 > version_info.txt
SignPath requires product name and version in every signed binary.
"""
import sys

PRODUCT = "Antragsnetz"
TEMPLATE = """VSVersionInfo(
  ffi=FixedFileInfo(filevers={t}, prodvers={t}),
  kids=[
    StringFileInfo([StringTable('040704B0', [
      StringStruct('ProductName', '{p}'),
      StringStruct('FileDescription', '{p} – Überblick über eine Antragsgrün-Veranstaltung'),
      StringStruct('ProductVersion', '{v}'),
      StringStruct('FileVersion', '{v}'),
      StringStruct('OriginalFilename', 'antragsnetz.exe'),
      StringStruct('LegalCopyright', 'AGPL-3.0'),
    ])]),
    VarFileInfo([VarStruct('Translation', [0x0407, 1200])]),
  ],
)
"""


def main(version: str) -> None:
    numbers = [int(x) for x in version.split("-")[0].split(".")][:4]
    t = tuple(numbers + [0] * (4 - len(numbers)))
    sys.stdout.reconfigure(encoding="utf-8")
    print(TEMPLATE.format(t=t, p=PRODUCT, v=version))


if __name__ == "__main__":
    main(sys.argv[1])
