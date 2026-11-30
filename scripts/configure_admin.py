"""Create the portal's local admin credentials without putting passwords in commands."""

import getpass
import secrets
from pathlib import Path

from dotenv import dotenv_values, set_key
from werkzeug.security import generate_password_hash


def main():
    env_file = Path(__file__).resolve().parent.parent / ".env"
    config = dotenv_values(env_file)
    if config.get("APP_ADMIN_PASSWORD_HASH"):
        print("O acesso administrativo já está configurado. Nenhuma configuração foi alterada.")
        return 0
    username = input("Usuário do portal [admin]: ").strip() or "admin"
    password = getpass.getpass("Crie uma senha para o portal (mínimo 8 caracteres): ")
    confirmation = getpass.getpass("Repita a senha: ")
    if len(password) < 8 or password != confirmation or len(username) > 80:
        print("Usuário inválido, senha curta ou confirmação diferente. Nenhuma configuração foi alterada.")
        return 1
    set_key(env_file, "APP_ADMIN_USERNAME", username)
    set_key(env_file, "APP_ADMIN_PASSWORD_HASH", generate_password_hash(password))
    if not config.get("FLASK_SECRET_KEY"):
        set_key(env_file, "FLASK_SECRET_KEY", secrets.token_hex(32))
    print("Acesso administrativo criado. Reinicie a aplicação e entre no portal.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
